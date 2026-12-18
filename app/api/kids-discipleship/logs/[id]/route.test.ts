import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAuthenticatedUser: vi.fn(),
  assertHouseholdAccess: vi.fn(),
  findLog: vi.fn(),
  findChild: vi.fn(),
  deleteLog: vi.fn(),
  lock: vi.fn(),
  readOutput: vi.fn(),
  saveOutput: vi.fn(),
  saveEntry: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  requireAuthenticatedUser: mocks.requireAuthenticatedUser,
}));

vi.mock("@/lib/householdService", () => ({
  assertHouseholdAccess: mocks.assertHouseholdAccess,
}));

vi.mock("@/lib/prisma", () => ({
  default: {
    $transaction: (run: (tx: object) => unknown) => run({
      $queryRaw: mocks.lock,
      journalEntryAI: { findUnique: mocks.readOutput, update: mocks.saveOutput },
      journalEntry: { update: mocks.saveEntry },
    }),
    journalEntry: {
      findUnique: mocks.findLog,
      delete: mocks.deleteLog,
    },
    prayerMember: {
      findUnique: mocks.findChild,
    },
  },
}));

import { DELETE, PATCH } from "./route";

function requestContext() {
  return { params: Promise.resolve({ id: "log-1" }) };
}

describe("Heritage tag review", () => {
  const tags = { circumstance: [], heartIssue: ["Dishonesty"], virtue: ["Honesty"], developmentalArea: [] };
  const output = {
    tags: { ...tags, heartIssue: ["Anger"] }, suggestedChildPrayerRequests: [{ title: "Speak truthfully" }],
    parentConsistencyNote: null, tagReviewVersion: 0,
  };
  const request = (body: object = { tags, tagReviewVersion: 0 }, revision = "log-1", headers = {}) =>
    PATCH(new Request("http://localhost/api/kids-discipleship/logs/log-1", {
      method: "PATCH", headers: { "x-parrot-log-revision": revision, ...headers }, body: JSON.stringify(body),
    }), requestContext());

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAuthenticatedUser.mockResolvedValue({ userId: "parent", errorResponse: null });
    mocks.findLog.mockResolvedValue({ id: "log-1", entryType: "DISCIPLESHIP", subjectMemberId: "child-1" });
    mocks.findChild.mockResolvedValue({ spaceId: "family", isChild: true });
    mocks.assertHouseholdAccess.mockResolvedValue(undefined);
    mocks.lock.mockResolvedValue([{ category: "ADMONITION", heritageOperationId: null }]);
    mocks.readOutput.mockResolvedValue({ call1: { summary: "Saved." }, call2: output });
  });

  it("saves both kinds of tags together without changing the reflection or prayer requests", async () => {
    const response = await request();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ tags, tagReviewVersion: 1 });
    expect(mocks.assertHouseholdAccess).toHaveBeenCalledWith("parent", "family");
    expect(mocks.saveOutput).toHaveBeenCalledWith({
      where: { entryId: "log-1" }, data: { call2: { ...output, tags, tagReviewVersion: 1 } },
    });
    expect(mocks.saveEntry).toHaveBeenCalledWith({
      where: { id: "log-1" }, data: { tags: ["Dishonesty", "Honesty"] },
    });
  });

  it("allows clearing every tag in a legacy log", async () => {
    mocks.readOutput.mockResolvedValue({ call1: {}, call2: { tags } });
    const empty = { ...tags, heartIssue: [], virtue: [] };
    expect((await request({ tags: empty, tagReviewVersion: 0 })).status).toBe(200);
    expect(mocks.saveEntry).toHaveBeenCalledWith({ where: { id: "log-1" }, data: { tags: [] } });
  });

  it("protects shared logs from edits by other households, account switches and invalid child records", async () => {
    mocks.assertHouseholdAccess.mockRejectedValueOnce(new Error("forbidden"));
    expect((await request()).status).toBe(403);
    expect((await request(undefined, "log-1", { "x-parrot-draft-scope": "other" })).status).toBe(412);
    mocks.findChild.mockResolvedValueOnce({ spaceId: "family", isChild: false });
    expect((await request()).status).toBe(404);
    expect(mocks.lock).not.toHaveBeenCalled();
  });

  it("rejects a stale log revision, an interrupted generation or a newer tag review", async () => {
    expect((await request(undefined, "old-revision")).status).toBe(409);
    mocks.readOutput.mockResolvedValueOnce({ call1: {}, call2: null });
    expect((await request()).status).toBe(409);
    mocks.readOutput.mockResolvedValueOnce({ call1: {}, call2: { ...output, tagReviewVersion: 1 } });
    expect((await request()).status).toBe(409);
    expect(mocks.saveOutput).not.toHaveBeenCalled();
    expect(mocks.saveEntry).not.toHaveBeenCalled();
  });

  it("rejects mixed edits, unrecognized or duplicate tags, missing fields and heart issues on Nurture logs", async () => {
    for (const invalid of [
      { tags, entryText: "Changed" }, { tags: { ...tags, virtue: ["Anger"] } },
      { tags: { ...tags, virtue: ["Honesty", "Honesty"] } }, { tags: { virtue: [] } },
      { tags: { ...tags, virtue: ["Honesty", "Courage", "Kindness", "Patience"] } },
    ]) {
      expect((await request({ tagReviewVersion: 0, ...invalid })).status).toBe(400);
    }
    mocks.lock.mockResolvedValueOnce([{ category: "NURTURE", heritageOperationId: null }]);
    expect((await request()).status).toBe(400);
    expect(mocks.saveEntry).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/kids-discipleship/logs/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAuthenticatedUser.mockResolvedValue({
      userId: "user-1",
      errorResponse: null,
    });
    mocks.assertHouseholdAccess.mockResolvedValue(undefined);
    mocks.findLog.mockResolvedValue({
      id: "log-1",
      entryType: "DISCIPLESHIP",
      subjectMemberId: "child-1",
    });
    mocks.findChild.mockResolvedValue({ spaceId: "space-1" });
  });

  it("deletes an authenticated household log", async () => {
    const response = await DELETE(
      new Request("http://localhost/api/kids-discipleship/logs/log-1", {
        method: "DELETE",
      }),
      requestContext()
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ success: true });
    expect(mocks.assertHouseholdAccess).toHaveBeenCalledWith(
      "user-1",
      "space-1"
    );
    expect(mocks.deleteLog).toHaveBeenCalledWith({ where: { id: "log-1" } });
  });

  it("does not delete a log outside the authenticated household", async () => {
    mocks.assertHouseholdAccess.mockRejectedValue(new Error("forbidden"));

    const response = await DELETE(
      new Request("http://localhost/api/kids-discipleship/logs/log-1", {
        method: "DELETE",
      }),
      requestContext()
    );

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ error: "Unauthorized" });
    expect(mocks.deleteLog).not.toHaveBeenCalled();
  });
});
