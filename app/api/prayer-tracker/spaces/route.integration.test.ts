import { randomUUID } from "node:crypto";
import { createAppPrismaClient } from "@/lib/prisma-client";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { DELETE as leaveSpace, GET as getSpace, PATCH as renameSpace, POST as createSpace } from "./route";
import { DELETE as deleteHousehold } from "./delete-household/route";
import { POST as invite } from "../invite/route";
import { POST as acceptInvite } from "../accept-invite/route";
import { PATCH as updateMember, POST as addMember } from "../members/route";
import { GET as getSync } from "../sync/route";
import { POST as addFamily, GET as getFamilies } from "../families/route";
import { DELETE as deleteFamily, PATCH as updateFamily } from "../families/[familyId]/route";
import { GET as read, POST as start, PATCH as assign } from "../rotation/session/route";
import { POST as confirmRotation } from "../rotation/confirm/route";
import { GET as getRotation } from "../rotation/route";
import { POST as postJournal } from "../journal/route";
import { POST as addFamilyRequest } from "../families/[familyId]/requests/route";
import { GET as trackerOverview } from "../overview/route";
import { GET as listRequests, POST as addRequest } from "../requests/route";
import { DELETE as deleteRequest, PATCH as updateRequest } from "../requests/[requestId]/route";
import { GET as getOverview } from "@/app/api/profile/overview/route";

if (process.env.RUN_DATABASE_INTEGRATION_TESTS === "1") config();
const databaseUrl = process.env.CI ? process.env.DATABASE_URL
  : process.env.RUN_DATABASE_INTEGRATION_TESTS === "1" ? process.env.TEST_DATABASE_URL : undefined;

let db: ReturnType<typeof createAppPrismaClient>;
let userId: string;
const accountIds: string[] = [];
vi.mock("@/lib/prisma", () => ({ get default() { return db; } }));
vi.mock("@/lib/auth", () => ({
  requireAuthenticatedUser: async () => ({
    userId, user: { $id: userId, name: "Provider Name", email: `${userId}@example.test` }, errorResponse: null,
  }),
}));

function account() {
  const id = randomUUID();
  accountIds.push(id);
  return id;
}

function request(body?: object, method = "POST") {
  return body ? new Request("http://localhost", { method, body: JSON.stringify(body) }) : new Request("http://localhost");
}

async function json(response: Promise<Response>) {
  const result = await response;
  expect(result.ok).toBe(true);
  return result.json();
}

// Poll through the public handler after each operation, just as a household member does.
async function trackRevision(spaceId: string) {
  async function read() {
    const sync = await json(getSync());
    expect(sync.spaceId).toBe(spaceId);
    expect(sync.version).toMatch(/^\d+$/);
    return BigInt(sync.version);
  }
  let previous = await read();
  return async (delta = 1) => {
    const current = await read();
    expect(current).toBe(previous + BigInt(delta));
    previous = current;
  };
}

describe.skipIf(!databaseUrl)("household prayer tracking", () => {
  beforeAll(() => {
    db = createAppPrismaClient(databaseUrl!);
  });
  afterAll(async () => {
    const where = { space: { createdByUserId: { in: accountIds } } };
    await db.prayerJournalEntry.deleteMany({ where });
    await db.prayerFamilyRequest.deleteMany({ where: { family: where } });
    await db.prayerPersonalRequest.deleteMany({ where });
    await db.prayerFamily.deleteMany({ where });
    await db.prayerMember.deleteMany({ where });
    await db.userProfile.deleteMany({ where: { appwriteUserId: { in: accountIds } } });
    await db.prayerFamilySpace.deleteMany({ where: { createdByUserId: { in: accountIds } } });
    await db.$disconnect();
  });

  it("resolves both adults' current first names across household views and preserves confirmed attribution", async () => {
    const owner = account();
    const invited = account();
    await db.userProfile.createMany({ data: [
      { appwriteUserId: owner, firstName: "Helene", lastName: "Lee", displayName: "Helene Lee" },
      { appwriteUserId: invited, firstName: "Anne Marie", displayName: "Anne Marie Smith" },
    ] });
    userId = owner;
    const { space, membership: creator } = await json(createSpace(request({ spaceName: "Our household", displayName: "Old label" })));
    expect(creator.displayName).toBe("Helene");
    const child = await json(addMember(request({ displayName: "Little Sparrow" })));
    userId = invited;
    const { membership: partner } = await json(acceptInvite(request({ shareCode: space.shareCode })));
    expect(partner.displayName).toBe("Anne Marie");
    const family = await json(addFamily(request({ familyName: "A family" })));
    await json(start(request(await json(getSync()))));
    const { rotation, version } = await json(read());
    await json(assign(request({ kind: "family", rotationId: rotation.id, spaceId: space.id, version,
      familyId: family.id, memberId: creator.id }, "PATCH")));
    await json(confirmRotation(request({ ...await json(getSync()), rotationId: rotation.id })));

    const previous = await json(getSync());
    await db.userProfile.update({ where: { appwriteUserId: owner }, data: { firstName: "Hélène" } });
    const renamed = await json(getSync());
    expect(renamed.version).toBe(previous.version);
    expect(renamed.nameVersion).not.toBe(previous.nameVersion);

    for (const viewer of [owner, invited]) {
      userId = viewer;
      const members = expect.arrayContaining([
        expect.objectContaining({ id: creator.id, displayName: "Hélène", role: "OWNER" }),
        expect.objectContaining({ id: partner.id, displayName: "Anne Marie", role: "MEMBER" }),
        expect.objectContaining({ id: child.id, displayName: "Little Sparrow", appwriteUserId: null }),
      ]);
      for (const handler of [getSpace, getOverview]) {
        const data = await json(handler(request()));
        expect(data.space).toMatchObject({ spaceName: "Our household", members });
        expect(data.membership.displayName).toBe(viewer === owner ? "Hélène" : "Anne Marie");
      }
      const rotation = await json(getRotation(request()));
      expect(rotation.members).toEqual(members);
      const attribution = { id: creator.id, displayName: "Hélène" };
      expect(rotation.families[0].lastPrayedBy).toEqual(attribution);
      expect((await json(getFamilies(request())))[0].lastPrayedBy).toEqual(attribution);
    }
    const changedFamily = await json(updateFamily(request({ parents: "Both", expected: { parents: "" } }, "PATCH"), { params: Promise.resolve({ familyId: family.id }) }));
    expect(changedFamily.lastPrayedBy).toEqual({ id: creator.id, displayName: "Hélène" });

    const beforeEdit = await json(getSync());
    expect(beforeEdit.version).not.toBe(renamed.version);
    for (const edit of [{ lastName: "New" }, { username: `user_${owner.slice(0, 8)}` }]) {
      await db.userProfile.update({ where: { appwriteUserId: owner }, data: edit });
      expect(await json(getSync())).toEqual(beforeEdit);
      expect((await json(getFamilies(request())))[0].lastPrayedBy.displayName).toBe("Hélène");
    }
  });

  it("uses the existing default or saved household label for accounts without a first name", async () => {
    const owner = account();
    const invited = account();
    userId = owner;
    const { space, membership: creator } = await json(createSpace(request({ spaceName: "Legacy family" })));
    expect(creator.displayName).toBe("You");
    userId = invited;
    await db.userProfile.create({ data: { appwriteUserId: invited, displayName: "Legacy Full Name", lastName: "Lee" } });
    expect((await json(acceptInvite(request({ shareCode: space.shareCode, displayName: " " })))).membership.displayName).toBe("Spouse");
    await db.prayerMember.update({ where: { id: creator.id }, data: { displayName: "Dad" } });
    userId = owner;
    expect((await json(createSpace(request({})))).membership.displayName).toBe("Dad");

    const pending = await db.prayerPersonalRequest.create({ data: { spaceId: space.id, requestText: "Test request" } });
    userId = invited;
    const flowId = randomUUID();
    const receiptId = vi.spyOn(crypto, "randomUUID").mockReturnValueOnce(flowId);
    try {
      await json(updateRequest(request({ isHouseholdRequest: true, markAnswered: true, expectedUpdatedAt: pending.dateUpdated }, "PATCH"), { params: Promise.resolve({ requestId: pending.id }) }));
    } finally {
      receiptId.mockRestore();
      await db.analyticsEngagementEvent.deleteMany({ where: { flowId } });
    }
    expect(await db.userProfile.findUniqueOrThrow({ where: { appwriteUserId: owner } })).toMatchObject({
      displayName: "User", firstName: null, answeredPersonalCount: 1,
    });
    expect(await db.userProfile.findUniqueOrThrow({ where: { appwriteUserId: invited } })).toMatchObject({
      displayName: "Legacy Full Name", lastName: "Lee", answeredPersonalCount: 1,
    });
    expect((await json(getSpace(request()))).space.members).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: creator.id, displayName: "Dad" }),
    ]));
  });

  it("tracks space, invite and member changes and stops reporting a departed household", async () => {
    const owner = account();
    const partner = account();
    userId = owner;
    const empty = { spaceId: null, version: null, nameVersion: null };
    expect(await json(getSync())).toEqual(empty);
    const { space } = await json(createSpace(request({ spaceName: "First home" })));
    const spaceId: string = space.id;
    const changed = await trackRevision(spaceId);

    await json(createSpace(request({})));
    await json(invite(request({})));
    await changed(0);
    await json(renameSpace(request({ spaceId, spaceName: "New home" }, "PATCH")));
    await changed();
    const { shareCode } = await json(invite(request({ regenerate: true })));
    await changed();

    userId = partner;
    const joined = await json(acceptInvite(request({ shareCode })));
    await changed();
    await json(acceptInvite(request({ shareCode })));
    await changed(0);
    userId = owner;
    const child = await json(addMember(request({ displayName: "Youngest" })));
    await changed();
    await json(updateMember(request({ memberId: child.id }, "PATCH")));
    await changed(0);
    await json(updateMember(request({ memberId: child.id, assignmentCapacity: 3 }, "PATCH")));
    await changed();
    await json(leaveSpace(request({ spaceId, removeMemberId: child.id }, "DELETE")));
    await changed();

    await json(leaveSpace(request({ spaceId, transferToMemberId: joined.membership.id }, "DELETE")));
    expect(await json(getSync())).toEqual(empty);
    userId = partner;
    await changed();
    userId = owner;
    await json(acceptInvite(request({ shareCode })));
    await changed();
    await json(leaveSpace(request({ spaceId }, "DELETE")));
    expect(await json(getSync())).toEqual(empty);
    userId = partner;
    await changed();
    await json(deleteHousehold(request({ spaceId }, "DELETE")));
    expect(await json(getSync())).toEqual(empty);
  });

  it("preserves independent edits and refuses a conflicting save without changing the revision", async () => {
    userId = account();
    const { space } = await json(createSpace(request({})));
    const family = await json(addFamily(request({ familyName: "Friends", children: ["Alex"] })));
    const patch = (body: object) => updateFamily(request(body, "PATCH"), { params: Promise.resolve({ familyId: family.id }) });
    const changed = await trackRevision(space.id);
    await json(patch({ children: ["Alex", "Max"], expected: { children: ["Alex"] } }));
    const saved = await json(patch({ parents: "Bea", expected: { parents: "" } }));
    expect(saved).toMatchObject({ children: ["Alex", "Max"], parents: "Bea" });
    await changed(2);
    expect((await patch({ children: ["Alex", "Sam"], expected: { children: ["Alex"] } })).status).toBe(409);
    await changed(0);
  });

  it("protects a newly linked request and a changed category from stale delete and archive actions", async () => {
    userId = account();
    await json(createSpace(request({})));
    const family = await json(addFamily(request({ familyName: "Friends" })));
    const context = { params: Promise.resolve({ familyId: family.id }) };
    const reviewed = await json(getSync());
    const prayer = await json(addRequest(request({ linkedToFamily: family.id, requestText: "Added later" })));
    expect((await deleteFamily(request(reviewed, "DELETE"), context)).status).toBe(409);
    expect(await db.prayerFamilyRequest.findUnique({ where: { id: prayer.id } })).toBeTruthy();
    await json(updateFamily(request({ categoryTag: "New", expected: { categoryTag: null } }, "PATCH"), context));
    const stale = request({ archive: true, expected: { categoryTag: null, archivedAt: null } }, "PATCH");
    expect((await updateFamily(stale, context)).status).toBe(409);
    await json(deleteFamily(request(await json(getSync()), "DELETE"), context));
    expect(await db.prayerFamilyRequest.findUnique({ where: { id: prayer.id } })).toBeNull();
  });

  it("joins once, accepts a corrected code and does not mix households across stale tabs", async () => {
    userId = account();
    const { space } = await json(createSpace(request({ spaceName: "Bridge" })));
    userId = account();
    const { space: other } = await json(createSpace(request({ spaceName: "Garden" })));
    const partner = userId = account();
    const join = (shareCode = space.shareCode) => acceptInvite(request({ shareCode }));
    expect((await join("wrong")).status).toBe(404);
    expect((await json(getSpace(request()))).space).toBeNull();
    const [first, second] = await Promise.all([json(join()), json(join())]);
    expect(second.membership.id).toBe(first.membership.id);
    expect((await join(other.shareCode)).status).toBe(409);
    expect((await json(getSpace(request()))).space.spaceName).toBe("Bridge");
    expect(await db.prayerMember.count({ where: { appwriteUserId: partner } })).toBe(1);
    expect(await db.prayerFamilySpace.count({ where: { createdByUserId: partner } })).toBe(0);

    const racing = userId = account();
    const [joined, created] = await Promise.all([join(), json(createSpace(request({ spaceName: "Separate" })))]);
    expect(await db.prayerMember.count({ where: { appwriteUserId: racing } })).toBe(1);
    expect(joined.status).toBe(created.space.id === space.id ? 200 : 409);
    expect((await json(getSpace(request()))).space.id).toBe(created.space.id);
  });

  it("shares the selected family request by ID and rejects missing or archived destinations", async () => {
    const owner = userId = account();
    const { space } = await json(createSpace(request({})));
    const first = await json(addFamily(request({ familyName: "Reed" })));
    const second = await json(addFamily(request({ familyName: "Reeds" })));
    const partner = userId = account();
    await json(acceptInvite(request({ shareCode: space.shareCode })));
    const changed = await trackRevision(space.id);
    const create = (linkedToFamily: string) => addRequest(request({ requestText: "New work", linkedToFamily }));
    const saved = await json(create(second.id));
    await changed();
    for (const viewer of [owner, partner]) {
      userId = viewer;
      expect(await json(listRequests())).toEqual([expect.objectContaining({ id: saved.id, familyId: second.id })]);
    }
    await db.prayerFamily.update({ where: { id: second.id }, data: { archivedAt: new Date() } });
    await db.prayerFamily.update({ where: { id: first.id }, data: { categoryTag: "Archived" } });
    for (const id of [first.id, second.id, "missing"]) expect((await create(id)).ok).toBe(false);
    await changed(0);
    expect(await json(listRequests())).toHaveLength(1);
    expect((await json(create("household"))).familyId).toBeNull();
    await changed();
  });

  it("keeps a shared family's category, prayer history and request when a partner restores it", async () => {
    const owner = account();
    const partner = account();
    userId = owner;
    const { space } = await json(createSpace(request({})));
    const family = await json(addFamily(request({ familyName: "Reed", categoryTag: "Church" })));
    await json(addFamily(request({ familyName: "Banks", categoryTag: "Church" })));
    const prayer = await json(addRequest(request({ linkedToFamily: family.id, requestText: "Moving" })));
    const patch = (body: object) => updateFamily(request(body, "PATCH"), { params: Promise.resolve({ familyId: family.id }) });
    const lastPrayedAt = "2026-01-01T12:00:00.000Z";
    await json(patch({ lastPrayedAt, expected: { lastPrayedAt: null } }));
    const active = { archivedAt: null, categoryTag: "Church" };
    // The previous client supplied an archive marker with the operation.
    const archived = await json(patch({ archive: true, categoryTag: "Archived", expected: active }));
    expect(archived).toMatchObject({ archivedAt: expect.any(String), categoryTag: "Church" });

    userId = partner;
    await json(acceptInvite(request({ shareCode: space.shareCode })));
    const changed = await trackRevision(space.id);
    const expected = { archivedAt: archived.archivedAt, categoryTag: "Church" };
    expect((await patch({ categoryTag: "New", expected: { categoryTag: "Church" } })).status).toBe(409);
    expect((await patch({ unarchive: true, categoryTag: null, expected })).status).toBe(409);
    expect((await patch({ unarchive: true, restoreCategory: "Archived", expected })).ok).toBe(false);
    await changed(0);
    const restore = { unarchive: true, restoreCategory: "Church", expected };
    await json(patch(restore));
    expect((await patch(restore)).status).toBe(409);
    await changed();
    for (const viewer of [owner, partner]) {
      userId = viewer;
      expect(await json(getFamilies(request()))).toContainEqual(expect.objectContaining({ ...active, id: family.id, lastPrayedAt }));
      expect(await json(listRequests())).toContainEqual(expect.objectContaining({ id: prayer.id, familyId: family.id }));
    }
  });

  it("rechecks custom restore categories in this household and requires a choice for old archives", async () => {
    userId = account();
    await json(createSpace(request({})));
    await json(addFamily(request({ familyName: "Another household", categoryTag: "Church" })));
    userId = account();
    const { space } = await json(createSpace(request({})));
    const family = await json(addFamily(request({ familyName: "Reed", categoryTag: "Church" })));
    const other = await json(addFamily(request({ familyName: "Banks", categoryTag: "Church" })));
    const patch = (id: string, body: object) => updateFamily(request(body, "PATCH"), { params: Promise.resolve({ familyId: id }) });
    const archive = { archive: true, expected: { archivedAt: null, categoryTag: "Church" } };
    const { archivedAt } = await json(patch(family.id, archive));
    const restore = { unarchive: true, expected: { archivedAt, categoryTag: "Church" } };
    await json(patch(other.id, archive));
    expect((await patch(family.id, { ...restore, restoreCategory: "Church" })).status).toBe(409);
    expect(await json(patch(family.id, { ...restore, restoreCategory: "Neighbors" })))
      .toMatchObject({ archivedAt: null, categoryTag: "Neighbors" });

    const legacy = await db.prayerFamily.create({ data: {
      spaceId: space.id, familyName: "Gray", parents: "", children: [], categoryTag: "Archived",
    } });
    const legacyRestore = { unarchive: true, expected: { archivedAt: null, categoryTag: "Archived" } };
    expect((await patch(legacy.id, legacyRestore)).status).toBe(409);
    expect(await json(patch(legacy.id, { ...legacyRestore, restoreCategory: null })))
      .toMatchObject({ archivedAt: null, categoryTag: null });
  });

  it("keeps a partner’s personal journal source private when editing, moving and retrying a suggestion", async () => {
    userId = account();
    const owner = userId;
    const partner = account();
    const author = await db.userProfile.create({ data: { appwriteUserId: owner, displayName: "Owner" } });
    await db.userProfile.create({ data: { appwriteUserId: partner, displayName: "Partner" } });
    const { space } = await json(createSpace(request({})));
    const family = await json(addFamily(request({ familyName: "Friends" })));
    const entry = await db.journalEntry.create({
      data: {
        spaceId: space.id, authorProfileId: author.id, entryText: "Private", tags: [],
        aiOutput: { create: { call1: {}, call2: { dashboardSignals: { recurringTheme: "virtue:Patience" } }, modelInfo: {} } },
      },
    });
    try {
      const add = () => addRequest(request({ requestText: "Pray for patience", linkedJournalEntryId: entry.id }));
      const shared = await json(add());
      expect((await json(trackerOverview())).stats.householdPrayerFocus.recurringThemes).toHaveLength(1);
      userId = partner;
      await json(acceptInvite(request({ shareCode: space.shareCode })));
      expect((await json(trackerOverview())).stats.householdPrayerFocus.recurringThemes).toEqual([]);
      expect(await json(listRequests())).toMatchObject([{ linkedJournalEntryId: null, suggestionKey: null }]);
      const edit = (fields: object) => updateRequest(request({ isHouseholdRequest: true, ...fields }, "PATCH"),
        { params: Promise.resolve({ requestId: shared.id }) });
      const saved = await json(edit({ requestText: "Edited prayer" }));
      expect(saved).not.toHaveProperty("linkedJournalEntryId");
      expect(saved).not.toHaveProperty("suggestionKey");
      const moved = await json(edit({ originalLinkedToFamily: "household", linkedToFamily: family.id }));
      expect(JSON.stringify(await json(getRotation(request())))).not.toContain(entry.id);
      userId = owner;
      expect(await json(add())).toMatchObject({ id: moved.id, familyId: family.id, requestText: "Edited prayer" });
      expect(await json(listRequests())).toHaveLength(1);
      // A historical duplicate in the household table must never take over
      // the identity of the edited request that moved to a family.
      const duplicate = await db.prayerPersonalRequest.create({
        data: { spaceId: space.id, linkedJournalEntryId: entry.id, requestText: "Pray for patience" },
      });
      expect(await json(add())).toMatchObject({ id: moved.id, requestText: "Edited prayer" });
      expect((await db.prayerPersonalRequest.findUniqueOrThrow({ where: { id: duplicate.id } })).suggestionKey).toBeNull();
    } finally {
      await db.journalEntry.delete({ where: { id: entry.id } });
    }
  });

  it.each([
    ["household", "before"], ["household", "after"], ["family", "before"], ["family", "after"],
  ])("keeps the original %s suggestion when edited %s the first replay", async (location, timing) => {
    userId = account();
    const { space } = await json(createSpace(request({})));
    const author = await db.userProfile.create({ data: { appwriteUserId: userId, displayName: "Author" } });
    const entry = await db.journalEntry.create({
      data: { spaceId: space.id, authorProfileId: author.id, entryText: "Source", tags: [] },
    });
    const suggestion = { requestText: "Original", linkedJournalEntryId: entry.id };
    const household = location === "household";
    try {
      const legacy = household
        ? await db.prayerPersonalRequest.create({ data: { ...suggestion, spaceId: space.id } })
        : await db.prayerFamilyRequest.create({
            data: { ...suggestion, familyId: (await json(addFamily(request({ familyName: "Friends" })))).id },
          });
      const retry = () => json(addRequest(request(suggestion)));
      if (timing === "after") expect((await retry()).id).toBe(legacy.id);
      const owner = userId;
      userId = account();
      await json(acceptInvite(request({ shareCode: space.shareCode })));
      await json(updateRequest(request({ isHouseholdRequest: household, notes: "Edited later" }, "PATCH"),
        { params: Promise.resolve({ requestId: legacy.id }) }));
      userId = owner;
      expect(await retry()).toMatchObject({ id: legacy.id, notes: "Edited later" });
      expect(await json(listRequests())).toHaveLength(1);
    } finally {
      await db.journalEntry.delete({ where: { id: entry.id } });
    }
  });

  it("recognizes a legacy Heritage prayer after moving it to a family and back", async () => {
    userId = account();
    const { space } = await json(createSpace(request({})));
    const author = await db.userProfile.create({ data: { appwriteUserId: userId, displayName: "Parent" } });
    const child = await json(addMember(request({ displayName: "Child" })));
    const family = await json(addFamily(request({ familyName: "Friends" })));
    const entry = await db.journalEntry.create({
      data: { spaceId: space.id, authorProfileId: author.id, entryType: "DISCIPLESHIP", subjectMemberId: child.id,
        entryText: "Source", tags: [] },
    });
    try {
      const suggestion = { requestText: "Patience", linkedJournalEntryId: entry.id, subjectMemberId: child.id };
      const old = await db.prayerPersonalRequest.create({ data: { ...suggestion, spaceId: space.id } });
      const move = (requestId: string, from: string, to: string) => json(updateRequest(
        request({ originalLinkedToFamily: from, linkedToFamily: to }, "PATCH"), { params: Promise.resolve({ requestId }) },
      ));
      const moved = await move(old.id, "household", family.id);
      const returned = await move(moved.id, family.id, "household");
      const retry = () => json(addRequest(request(suggestion)));
      expect(await retry()).toMatchObject({ id: returned.id, subjectMemberId: child.id });
      // A move completed on an older build could already have lost both fields.
      await db.prayerPersonalRequest.update({
        where: { id: returned.id }, data: { suggestionKey: null, subjectMemberId: null },
      });
      expect(await retry()).toMatchObject({ id: returned.id, subjectMemberId: child.id });
      expect(await json(listRequests())).toHaveLength(1);
    } finally {
      await db.journalEntry.delete({ where: { id: entry.id } });
    }
  });

  it.each(["household", "family"])("rejects stale %s sheet saves and moves but permits an explicit reopen", async location => {
    userId = account();
    const { space } = await json(createSpace(request({})));
    const family = await json(addFamily(request({ familyName: "Friends" })));
    const household = location === "household";
    const from = household ? "household" : family.id;
    const answeredAt = new Date("2026-11-13T16:01:02.123Z");
    const data = { requestText: "Answered prayer", status: "ANSWERED" as const, answeredAt, lastPrayedAt: answeredAt };
    const prayer = household
      ? await db.prayerPersonalRequest.create({ data: { ...data, spaceId: space.id } })
      : await db.prayerFamilyRequest.create({ data: { ...data, familyId: family.id } });
    const changed = await trackRevision(space.id);
    const patch = (fields: object) => updateRequest(request({ isHouseholdRequest: household, ...fields }, "PATCH"),
      { params: Promise.resolve({ requestId: prayer.id }) });
    for (const to of [household ? family.id : "household", from]) {
      const stale = await patch({
        requestText: data.requestText, notes: "Old edit", status: "ACTIVE", lastPrayedAt: null,
        linkedToFamily: to, originalLinkedToFamily: from,
      });
      expect(stale.status).toBe(409);
      expect((await stale.json()).error).toMatch(/refresh/i);
      await changed(0);
    }
    const stamp = answeredAt.toISOString();
    expect(await json(listRequests())).toMatchObject([{
      id: prayer.id, status: "ANSWERED", answeredAt: stamp, lastPrayedAt: stamp, notes: null,
    }]);
    expect((await patch({ status: "ACTIVE" })).status).toBe(409);
    await changed(0);
    expect(await json(patch({ reopenId: randomUUID(), expectedUpdatedAt: prayer.dateUpdated }))).toMatchObject({
      id: prayer.id, status: "ACTIVE", answeredAt: null, lastPrayedAt: stamp,
    });
    await changed();
  });

  it.each(["household", "family"])("binds %s Undo and retries to the reopening partner and exact request revision", async location => {
    const owner = account();
    userId = owner;
    const { space } = await json(createSpace(request({})));
    const family = await json(addFamily(request({ familyName: "Rivera" })));
    const household = location === "household";
    const data = {
      requestText: "Rivera move", status: "ANSWERED" as const,
      answeredAt: household ? new Date("2026-11-20T07:12:06.456Z") : null,
      lastPrayedAt: new Date("2026-11-23T10:18:42.222Z"),
    };
    const prayer = household
      ? await db.prayerPersonalRequest.create({ data: { ...data, spaceId: space.id } })
      : await db.prayerFamilyRequest.create({ data: { ...data, familyId: family.id } });
    const partner = account();
    userId = partner;
    await json(acceptInvite(request({ shareCode: space.shareCode })));
    const changed = await trackRevision(space.id);
    const patch = (fields: object) => updateRequest(request({ isHouseholdRequest: household, ...fields }, "PATCH"),
      { params: Promise.resolve({ requestId: prayer.id }) });
    const latest = async () => (await json(listRequests()))[0];
    const first = await latest();
    const reopenId = randomUUID();
    const reopen = { reopenId, expectedUpdatedAt: first.dateUpdated };
    expect(first.dateUpdated).toBe(prayer.dateUpdated.toISOString());
    expect((await patch({ ...reopen, notes: "Unsaved" })).status).toBe(409);
    expect((await patch({ reopenId })).status).toBe(409);
    await changed(0);

    const [active, replay] = await Promise.all([json(patch(reopen)), json(patch(reopen))]);
    expect(active).toEqual(replay);
    expect(active).not.toHaveProperty("reopenReceipt");
    expect(active).toMatchObject({ status: "ACTIVE", answeredAt: null, lastPrayedAt: first.lastPrayedAt });
    expect(await latest()).toMatchObject({ reopenId, dateUpdated: active.dateUpdated });
    const undo = { undoReopenId: reopenId, expectedUpdatedAt: active.dateUpdated };
    await changed();
    userId = owner;
    expect(await latest()).toMatchObject({ reopenId: null });
    expect(await latest()).not.toHaveProperty("reopenReceipt");
    expect(JSON.stringify(await json(getRotation(request())))).not.toContain("reopenReceipt");
    expect((await patch(undo)).status).toBe(409);
    expect((await patch({ ...reopen, reopenId: randomUUID() })).status).toBe(409);
    const staleAnswer = await patch({ markAnswered: true, expectedUpdatedAt: first.dateUpdated });
    expect(staleAnswer.status).toBe(409);
    expect((await staleAnswer.json()).error).toBe("This request changed. Check the latest details before trying again.");
    await changed(0);

    userId = partner;
    const restored = await json(patch(undo));
    expect(await json(patch(undo))).toEqual(restored);
    expect(await latest()).toMatchObject({
      status: "ANSWERED", answeredAt: first.answeredAt, lastPrayedAt: first.lastPrayedAt, reopenId,
    });
    expect((await patch(reopen)).status).toBe(409);
    await changed();

    const second = await json(patch({ reopenId: randomUUID(), expectedUpdatedAt: restored.dateUpdated }));
    expect((await patch(undo)).status).toBe(409);
    const secondUndo = { undoReopenId: (await latest()).reopenId, expectedUpdatedAt: second.dateUpdated };
    userId = owner;
    await json(patch({ notes: "Partner edit" }));
    userId = partner;
    expect((await patch(secondUndo)).status).toBe(409);
    expect(await latest()).toMatchObject({ status: "ACTIVE", notes: "Partner edit", reopenId: null });
    await changed(2);
  });

  it("increments once for each prayer mutation, including multi-row confirmations, moves, and deletes", async () => {
    userId = account();
    const { space, membership } = await json(createSpace(request({})));
    const changed = await trackRevision(space.id);
    const family = await json(addFamily(request({ familyName: "Friend" })));
    const familyContext = { params: Promise.resolve({ familyId: family.id }) };
    await changed();
    await json(updateFamily(request({ familyName: "Friends", expected: { familyName: "Friend" } }, "PATCH"), familyContext));
    await changed();

    const personal = await json(addRequest(request({ requestText: "Household prayer" })));
    const requestContext = (requestId: string) => ({ params: Promise.resolve({ requestId }) });
    await changed();
    const familyRequest = await json(addRequest(request({ requestText: "Family prayer", linkedToFamily: family.id })));
    await changed();
    await json(addFamilyRequest(request({ requestText: "Another prayer" }), familyContext));
    await changed();
    await json(updateRequest(request({ isHouseholdRequest: true, notes: "Update" }, "PATCH"), requestContext(personal.id)));
    await changed();
    await json(updateRequest(request({ isHouseholdRequest: false, notes: "Update" }, "PATCH"), requestContext(familyRequest.id)));
    await changed();

    expect((await confirmRotation(request({}))).status).toBe(409);
    await changed(0);
    await json(start(request(await json(getSync()))));
    await changed();
    const current = await json(read());
    const { receipt } = await json(confirmRotation(request({ ...current, rotationId: current.rotation.id })));
    expect(receipt).toMatchObject({ familyCount: 1, requestCount: 3, confirmedById: membership.id });
    await changed();

    const move = (id: string, from: string, to: string) => updateRequest(
      request({ originalLinkedToFamily: from, linkedToFamily: to }, "PATCH"), requestContext(id),
    );
    expect((await move(personal.id, "household", randomUUID())).status).toBe(404);
    await changed(0);
    const moved = await json(move(personal.id, "household", family.id));
    expect(moved).toMatchObject({ familyId: family.id, requestText: "Household prayer" });
    await changed();
    const movedBack = await json(move(moved.id, family.id, "household"));
    expect(movedBack).toMatchObject({ familyId: null, requestText: "Household prayer" });
    await changed();
    await json(deleteRequest(request({ isHouseholdRequest: true }, "DELETE"), requestContext(movedBack.id)));
    await changed();
    await json(deleteRequest(request({ isHouseholdRequest: false }, "DELETE"), requestContext(familyRequest.id)));
    await changed();
    await json(deleteFamily(request(await json(getSync()), "DELETE"), familyContext));
    await changed();
    await json(postJournal(request({ entryText: "A household prayer" })));
    await changed();
  });

  it("preserves exact revisions for concurrent writes and isolates other households", async () => {
    const other = account();
    userId = other;
    await json(createSpace(request({})));
    const otherSnapshot = await json(getSync());
    userId = account();
    const { space } = await json(createSpace(request({})));
    await db.prayerFamilySpace.update({ where: { id: space.id }, data: { version: BigInt("9007199254740993") } });
    expect(await json(getSync())).toMatchObject({ spaceId: space.id, version: "9007199254740993" });
    const changed = await trackRevision(space.id);
    await Promise.all(["A", "B", "C"].map(familyName => json(addFamily(request({ familyName })))));
    await changed(3);
    userId = other;
    expect(await json(getSync())).toEqual(otherSnapshot);
  });

  it("rolls back a saved prayer if the revision increment fails", async () => {
    userId = account();
    const { space } = await json(createSpace(request({})));
    const maxRevision = "9223372036854775807";
    await db.prayerFamilySpace.update({ where: { id: space.id }, data: { version: BigInt(maxRevision) } });
    await expect(addFamily(request({ familyName: "Uncommitted" }))).rejects.toThrow();
    expect(await db.prayerFamily.count({ where: { spaceId: space.id } })).toBe(0);
    expect((await json(getSync())).version).toBe(maxRevision);
  });
});
