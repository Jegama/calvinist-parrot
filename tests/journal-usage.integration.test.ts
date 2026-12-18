import { createHash, randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { config } from "dotenv";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { POST as addPrayer } from "@/app/api/prayer-tracker/requests/route";
import { POST as continueChat } from "@/app/api/journal/entries/[id]/continue-chat/route";
import { GET as listPersonal, POST as createPersonal } from "@/app/api/journal/entries/route";
import { GET as readFocus } from "@/app/api/journal/focus/route";
import { GET as readPersonal } from "@/app/api/journal/entries/[id]/route";
import { POST as retryPersonal } from "@/app/api/journal/entries/[id]/reprocess/route";
import { POST as createPlan, PATCH as updatePlan } from "@/app/api/kids-discipleship/annual-plan/route";
import { POST as createVision, PATCH as updateVision } from "@/app/api/kids-discipleship/monthly-vision/route";
import { journalHeaders, journalRevisionId } from "@/lib/journal-draft";
import { GET as listHeritage, POST as createHeritage } from "@/app/api/kids-discipleship/logs/route";
import { GET as readHeritage, PATCH as editHeritage } from "@/app/api/kids-discipleship/logs/[id]/route";
import { POST as retryHeritage } from "@/app/api/kids-discipleship/logs/[id]/reprocess/route";
import { GET as readPrayerFocus } from "@/app/api/kids-discipleship/prayer-focus/route";
import { GET as readDevotional } from "@/app/api/devotional-generation/route";
import { getDevotionalId } from "@/utils/devotionalUtils";
import { journalResponses } from "./fixtures/journal-responses";

if (process.env.RUN_DATABASE_INTEGRATION_TESTS === "1") config();
const databaseUrl = process.env.CI ? process.env.DATABASE_URL
  : process.env.RUN_DATABASE_INTEGRATION_TESTS === "1" ? process.env.TEST_DATABASE_URL : undefined;
const spaceId = randomUUID();
const userId = `reader-${spaceId}`;
const memberId = `child-${spaceId}`;
const profileId = `profile-${spaceId}`;
const text = "Today I had a hard time listening patiently and I want to grow in kindness toward my family.";
const devotional = { title: "Patience", bible_verse: "James 1:19", devotional: "Be quick to listen." };
const returnedModel = "claude-haiku-5-5-test-version";
let db: PrismaClient;
let signedInUser = userId;
let invalidStage: keyof typeof journalResponses | undefined;

vi.mock("@/lib/prisma", () => ({ get default() { return db; } }));
vi.mock("@/lib/auth", () => ({ requireAuthenticatedUser: async () => ({ userId: signedInUser, errorResponse: null }) }));
vi.mock("@/utils/generateConversationName", () => ({ generateConversationName: async () => "Synthetic conversation" }));
vi.mock("@tavily/core", () => ({ tavily: () => ({ search: async () => ({ results: [] }) }) }));

// Exercise the actual SDKs and adapters, with deterministic provider responses at the HTTP boundary.
const transport = vi.fn<typeof fetch>(async (url, init) => {
  const body = JSON.parse(String(init?.body));
  if (String(url).includes(":generateContent")) {
    expect(String(url)).toContain("gemini-4-hydrogen");
    return Response.json({
      modelVersion: "gemini-4-hydrogen",
      candidates: [{ content: { role: "model", parts: [{ text: JSON.stringify(devotional) }] } }],
      usageMetadata: { promptTokenCount: 36, candidatesTokenCount: 5, thoughtsTokenCount: 19, totalTokenCount: 60 },
    });
  }
  expect(new URL(String(url)).pathname).toBe("/v1/messages");
  expect(body.model).toBe("claude-haiku-5-5");
  const properties = body.output_config.format.schema.properties;
  const responseKeys: Array<keyof typeof journalResponses> =
    ["summary", "title", "heartReflection", "scripture", "suggestedPrayerRequests", "suggestedChildPrayerRequests"];
  const key = responseKeys.find((field) => Object.hasOwn(properties, field));
  if (!key) throw new Error("Unrecognized journal schema");
  const response = key === invalidStage ? "{" : JSON.stringify(journalResponses[key]);
  return anthropicResponse(response, returnedModel);
});

function anthropicResponse(text: string, model: string) {
  return Response.json({
    model, content: [{ type: "text", text }],
    usage: { input_tokens: 15, output_tokens: 4, output_tokens_details: { thinking_tokens: 2 } },
  });
}

function pauseNextResponse(output: object, model: string) {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  transport.mockImplementationOnce(async () => {
    started.resolve();
    await release.promise;
    return anthropicResponse(JSON.stringify(output), model);
  });
  return { started: started.promise, release: release.resolve };
}

const features = [
  { feature: "personal_journal", create: createPersonal, retry: retryPersonal, failing: "heartReflection", stage: "call1b",
    stages: ["call1a", "call1b", "call1c", "call2"] },
  { feature: "heritage_journal", create: createHeritage, retry: retryHeritage, failing: "suggestedChildPrayerRequests", stage: "call2",
    stages: ["call1", "call2"] },
] as const;

function request() {
  return new Request("http://localhost/api", { method: "POST",
    body: JSON.stringify({ entryText: text, memberId, category: "NURTURE" }) });
}

async function readEvents(response: Response) {
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toContain("ndjson");
  return (await response.text()).trim().split("\n").map(line => JSON.parse(line));
}

describe.skipIf(!databaseUrl)("structured generation through the HTTP handlers and PostgreSQL", () => {
  let pool: Pool;
  const operationIds: string[] = [];
  const chatIds: string[] = [];
  let savedDevotionalId: string | undefined;

  beforeAll(async () => {
    pool = new Pool({ connectionString: databaseUrl });
    db = new PrismaClient({ adapter: new PrismaPg(pool) });
    await db.userProfile.create({ data: { id: profileId, appwriteUserId: userId, displayName: "Synthetic reader" } });
    await db.prayerFamilySpace.create({ data: { id: spaceId, spaceName: "Synthetic household", shareCode: spaceId, createdByUserId: userId } });
    await db.prayerMember.createMany({ data: [
      { spaceId, displayName: "Adult", appwriteUserId: userId },
      { spaceId, displayName: "Child", id: memberId, isChild: true, birthdate: new Date("2019-01-02") },
    ] });
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.stubGlobal("fetch", transport);
  });

  afterAll(async () => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    await db.$executeRaw`DELETE FROM "AnalyticsEngagementEvent" WHERE "flowId" = ANY(${operationIds}::text[])`;
    await db.prayerPersonalRequest.deleteMany({ where: { spaceId } });
    await db.chatAnalyticsEvent.deleteMany({ where: { chatId: { in: chatIds } } });
    await db.chatMessage.deleteMany({ where: { chatId: { in: chatIds } } });
    await db.chatHistory.deleteMany({ where: { id: { in: chatIds } } });
    await db.$executeRaw`DELETE FROM "AnalyticsJournalCompletion" WHERE "operationId" = ANY(${operationIds}::text[])`;
    await db.$executeRaw`DELETE FROM "AnalyticsAccountAction" WHERE "accountId" = ${userId}`;
    await db.providerCallAttempt.deleteMany({ where: { operationId: { in: operationIds } } });
    if (savedDevotionalId) await db.parrotDevotionals.deleteMany({ where: { devotional_id: savedDevotionalId } });
    await db.journalEntry.deleteMany({ where: { authorProfileId: profileId } });
    await db.prayerMember.deleteMany({ where: { spaceId } });
    await db.prayerFamilySpace.deleteMany({ where: { id: spaceId } });
    await db.userProfile.deleteMany({ where: { appwriteUserId: userId } });
    await db.$disconnect();
    await pool.end();
  });

  function submit(body: object, headers?: HeadersInit) {
    return new Request("http://localhost/api", { method: "POST", headers, body: JSON.stringify(body) });
  }

  it("searches personal titles and bodies before pagination within the current writer’s journal", async () => {
    const partner = await db.userProfile.create({ data: { appwriteUserId: randomUUID(), displayName: "Partner" } });
    const entry = {
      authorProfileId: profileId, spaceId, entryText: text, tags: ["Friendship"],
      aiOutput: { create: { call1: { title: "A 50% chance of Snow_Fall", oneSentenceSummary: "Secret summary" }, modelInfo: {} } },
    };
    const search = async (query: string, options = "") =>
      (await listPersonal(new Request(`http://localhost/api?search=${encodeURIComponent(query)}${options}`))).json();
    try {
      await db.prayerMember.create({ data: { spaceId, appwriteUserId: partner.appwriteUserId, displayName: "Partner" } });
      const titleOnly = await db.journalEntry.create({ data: { ...entry, entryDate: new Date("2024-01-01") } });
      const bodyOnly = await db.journalEntry.create({
        data: { authorProfileId: profileId, spaceId, entryText: "Fresh snow today", tags: [] },
      });
      const privateEntry = await db.journalEntry.create({
        data: { ...entry, authorProfileId: partner.id, entryText: "Fresh snow at home", entryDate: new Date("2024-01-01") },
      });
      const log = await db.journalEntry.create({
        data: { ...entry, entryType: "DISCIPLESHIP", subjectMemberId: memberId, entryText: "Fresh snow at school" },
      });
      expect(await search("SNOW", "&limit=1")).toMatchObject({ entries: [{ id: bodyOnly.id }], total: 2, totalPages: 2 });
      expect(await search("snow", "&limit=1&page=2")).toMatchObject({ entries: [{ id: titleOnly.id }], total: 2 });
      expect(await search("snow", "&tags=Friendship")).toMatchObject({ entries: [{ id: titleOnly.id }], total: 1 });
      for (const phrase of ["50% CHANCE", "_", "%"]) {
        expect(await search(phrase)).toMatchObject({ entries: [{ id: titleOnly.id }], total: 1 });
      }
      expect(await search("Fresh")).toMatchObject({ entries: [{ id: bodyOnly.id }], total: 1 });
      expect(await search("Secret summary")).toMatchObject({ entries: [], total: 0 });

      signedInUser = partner.appwriteUserId;
      expect(await search("snow")).toMatchObject({ entries: [{ id: privateEntry.id }], total: 1 });
      expect((await readPersonal(request(), { params: Promise.resolve({ id: titleOnly.id }) })).status).toBe(403);
      const household = await readHeritage(request(), { params: Promise.resolve({ id: log.id }) });
      expect(await household.json()).toMatchObject({ log: { id: log.id, entryText: log.entryText } });
      const focus = await readFocus(new Request("http://localhost/api?days=30"));
      expect(await focus.json()).toMatchObject({ entriesAnalyzed: 0, periodDays: 30 });
      const switched = new Request("http://localhost/api?days=30", { headers: await journalHeaders(userId) });
      expect((await readFocus(switched)).status).toBe(412);
    } finally {
      signedInUser = userId;
      await db.journalEntry.deleteMany({ where: { authorProfileId: partner.id } });
      await db.prayerMember.deleteMany({ where: { spaceId, appwriteUserId: partner.appwriteUserId } });
      await db.userProfile.delete({ where: { id: partner.id } });
    }
  });

  it.each(features)("enforces the inclusive $feature word limits on the main text alone", async ({ create }) => {
    invalidStage = undefined;
    const input = (count: number) => ({
      entryText: "  two-words!\t\n".repeat(count), memberId, category: "NURTURE", gospelConnection: text,
    });
    const attempts = transport.mock.calls.length;
    for (const [count, error] of [[14, "Add 1 more word"], [2001, "Remove 1 word"]] as const) {
      const rejected = await create(submit(input(count)));
      expect(rejected.status).toBe(400);
      expect((await rejected.json()).error).toContain(error);
    }
    expect(transport).toHaveBeenCalledTimes(attempts);
    for (const count of [15, 2000]) {
      const events = await readEvents(await create(submit(input(count))));
      operationIds.push(events[0].entry.id);
      expect(events[0].entry.entryText).toBe(input(count).entryText);
    }
  });

  it("only acknowledges a dated Personal replay for the saved instant", async () => {
    invalidStage = undefined;
    const draftId = randomUUID();
    operationIds.push(draftId);
    const input = { draftId, entryText: text, entryDate: "2026-01-01T01:15:20.123Z" };
    await readEvents(await createPersonal(submit(input)));
    const attempts = transport.mock.calls.length;
    const same = await createPersonal(submit({ ...input, entryDate: "2025-12-31T19:15:20.123-06:00" }));
    expect(await readEvents(same)).toMatchObject([{ replayed: true, entry: { id: draftId, entryDate: input.entryDate } }]);
    const changed = await createPersonal(submit({ ...input, entryDate: "2026-01-02T01:15:20.123Z" }));
    expect(changed.status).toBe(409);
    expect((await createPersonal(submit({ ...input, entryDate: "invalid" }))).status).toBe(400);
    const row = await db.journalEntry.findUniqueOrThrow({ where: { id: draftId } });
    expect(row.entryDate.toISOString()).toBe(input.entryDate);
    expect(transport).toHaveBeenCalledTimes(attempts);
  });

  it.each(features)("returns the durable $feature result during delayed lease cleanup", async ({ create, retry }) => {
    invalidStage = undefined;
    const personal = create === createPersonal;
    const id = randomUUID();
    operationIds.push(id);
    const input = { draftId: id, entryText: text, memberId, category: "NURTURE" };
    await readEvents(await create(submit(input)));
    const attempts = transport.mock.calls.length;
    await db.journalReflectionLease.create({
      data: { entryId: id, owner: randomUUID(), expiresAt: new Date(Date.now() + 300000) },
    });
    const replay = await readEvents(await create(submit(input)));
    expect(replay[0]).toMatchObject({ replayed: true, entry: { id, generationStatus: "complete" } });
    const listing = await (personal ? listPersonal : listHeritage)(new Request("http://localhost/api?memberId=" + memberId));
    const data = await listing.json();
    expect((data.entries ?? data.logs).find((row: { id: string }) => row.id === id)).toMatchObject({ generationStatus: "complete" });
    const context = { params: Promise.resolve({ id }) };
    const detail = await (personal ? readPersonal : readHeritage)(request(), context);
    const row = await detail.json();
    expect((row.log ?? row).generationStatus).toBe("complete");
    const conflict = await retry(request(), context);
    expect(conflict.status).toBe(409);
    if (personal) {
      const body = await conflict.json();
      expect(body).toMatchObject({ generationStatus: "complete", entry: replay[0].entry });
      expect(body.entry).not.toHaveProperty("reflectionLease");
      expect(body.entry).not.toHaveProperty("authorProfileId");
    }
    expect(transport).toHaveBeenCalledTimes(attempts);
  });

  it.each(features)("acknowledges a replayed $feature draft once without regenerating", async ({ create, stages }) => {
    invalidStage = undefined;
    const draftId = await journalRevisionId(randomUUID(), create === createPersonal
      ? { entryText: text }
      : { category: "NURTURE", entryText: text, gospelConnection: "" });
    operationIds.push(draftId);
    const input = { draftId, entryText: text, memberId, category: "NURTURE" };
    const headers = await journalHeaders(userId);
    const attempts = transport.mock.calls.length;
    const count = await db.userProfile.findUniqueOrThrow({ where: { id: profileId } });
    const entries = await Promise.all([1, 2].map(async () => readEvents(await create(submit(input, headers)))));
    expect(entries.flatMap(events => events.filter(event => event.replayed))).toHaveLength(1);
    expect(entries.map(events => events[0].entry.id)).toEqual([draftId, draftId]);
    const receipt = await readEvents(await create(submit(input, headers)));
    expect(receipt).toHaveLength(1);
    expect(receipt[0]).toMatchObject({
      type: "entry_created", replayed: true,
      entry: { id: draftId, entryText: text, aiOutput: { call1: expect.any(Object), call2: expect.any(Object) } },
    });
    expect((await create(submit({ ...input, entryText: text + " Another thought." }, headers))).status).toBe(409);
    expect(transport).toHaveBeenCalledTimes(attempts + stages.length);
    const after = await db.userProfile.findUniqueOrThrow({ where: { id: profileId } });
    expect(after.journalEntriesCount - count.journalEntriesCount).toBe(create === createPersonal ? 1 : 0);
  });

  it.each(features)("blocks $feature retries while a lost receipt is replayed during generation", async ({ create, retry, stages }) => {
    invalidStage = undefined;
    const personal = create === createPersonal;
    const id = randomUUID();
    operationIds.push(id);
    const input = { draftId: id, entryText: text, memberId, category: "NURTURE" };
    const before = transport.mock.calls.length;
    const first = pauseNextResponse(personal ? journalResponses.title : journalResponses.summary, returnedModel);
    const original = await create(submit(input));
    await first.started;
    const context = { params: Promise.resolve({ id }) };
    try {
      const replay = await readEvents(await create(submit(input)));
      expect(replay).toHaveLength(1);
      expect(replay[0]).toMatchObject({ replayed: true, entry: { id, generationStatus: "pending" } });
      const listing = await (personal ? listPersonal : listHeritage)(new Request("http://localhost/api?memberId=" + memberId));
      const data = await listing.json();
      expect((data.entries ?? data.logs).find((row: { id: string }) => row.id === id)).toMatchObject({ generationStatus: "pending" });
      const detail = await (personal ? readPersonal : readHeritage)(request(), context);
      const row = await detail.json();
      expect((row.log ?? row).generationStatus).toBe("pending");
      const blocked = await retry(request(), context);
      expect(blocked.status).toBe(409);
      expect(await blocked.json()).toMatchObject({ generationStatus: "pending" });
      expect(transport).toHaveBeenCalledTimes(before + 1);
    } finally {
      first.release();
      await readEvents(original);
    }
    const receipt = await readEvents(await create(submit(input)));
    expect(receipt[0].entry.generationStatus).toBe("complete");
    expect(await db.journalReflectionLease.findUnique({ where: { entryId: id } })).toBeNull();
    expect(transport).toHaveBeenCalledTimes(before + stages.length);
  });

  it.each(features)("finishes a claimed $feature reflection when the reader disconnects", async ({ create, retry, stages }) => {
    invalidStage = undefined;
    const id = randomUUID();
    operationIds.push(id);
    const input = { draftId: id, entryText: text, memberId, category: "NURTURE" };
    const before = transport.mock.calls.length;
    const first = pauseNextResponse(create === createPersonal ? journalResponses.title : journalResponses.summary, returnedModel);
    const stream = await create(submit(input));
    await first.started;
    try {
      await stream.body!.cancel();
      expect((await retry(request(), { params: Promise.resolve({ id }) })).status).toBe(409);
      expect(transport).toHaveBeenCalledTimes(before + 1);
    } finally {
      first.release();
    }
    await vi.waitFor(async () => {
      expect(await db.journalReflectionLease.findUnique({ where: { entryId: id } })).toBeNull();
    }, { timeout: 5000 });
    expect((await readEvents(await create(submit(input))))[0].entry.generationStatus).toBe("complete");
    expect(transport).toHaveBeenCalledTimes(before + stages.length);
  });

  it("rejects a changed account on each draft save and reflection retry", async () => {
    const headers = await journalHeaders("another-member");
    const poll = () => new Request("http://localhost/api?memberId=" + memberId, { headers });
    for (const list of [listPersonal, listHeritage]) expect((await list(poll())).status).toBe(412);
    for (const detail of [readPersonal, readHeritage]) {
      expect((await detail(poll(), { params: Promise.resolve({ id: "existing" }) })).status).toBe(412);
    }
    const write = () => submit({
      entryText: text, category: "NURTURE", memberId, planId: "plan", visionId: "vision",
      characterGoal: "Kindness", competencyGoal: "Piano", year: 2032,
    }, headers);
    for (const save of [createPersonal, createHeritage, createPlan, updatePlan, createVision, updateVision]) {
      expect((await save(write())).status).toBe(412);
    }
    for (const retry of [retryPersonal, retryHeritage]) {
      expect((await retry(write(), { params: Promise.resolve({ id: "existing" }) })).status).toBe(412);
    }
  });

  it("acknowledges only the same plan or vision snapshot without changing its saved version", async () => {
    const year = new Date().getFullYear() + 2;
    const yearMonth = year + "-03";
    const plan = { memberId, year, draftId: randomUUID(), characterGoal: "Patience", competencyGoal: "Cooking" };
    const vision = { memberId, yearMonth, draftId: randomUUID(), encourage: "Keep going" };
    const saved = await (await createPlan(submit(plan))).json();
    const recorded = await (await createVision(submit(vision))).json();
    expect(await (await createPlan(submit(plan))).json()).toEqual(saved);
    expect(await (await createVision(submit(vision))).json()).toEqual(recorded);
    expect((await createPlan(submit({ ...plan, year: year + 1 }))).status).toBe(409);
    expect((await createVision(submit({ ...vision, yearMonth: year + "-04" }))).status).toBe(409);
    const patchPlan = { planId: plan.draftId, characterAction: "Listen", expectedUpdatedAt: saved.plan.updatedAt };
    const patchVision = { visionId: vision.draftId, correct: "Practice", expectedUpdatedAt: recorded.vision.updatedAt };
    const updated = await (await updatePlan(submit(patchPlan))).json();
    const revised = await (await updateVision(submit(patchVision))).json();
    const retry = { "x-parrot-draft-retry": "1" };
    expect((await updatePlan(submit(patchPlan))).status).toBe(409);
    expect((await updateVision(submit(patchVision))).status).toBe(409);
    expect(await (await updatePlan(submit(patchPlan, retry))).json()).toEqual(updated);
    expect(await (await updateVision(submit(patchVision, retry))).json()).toEqual(revised);
    expect((await createPlan(submit(plan))).status).toBe(409);
    expect((await createVision(submit(vision))).status).toBe(409);
    expect((await updatePlan(submit({ ...patchPlan, characterAction: "Changed" }, retry))).status).toBe(409);
    expect((await updateVision(submit({ ...patchVision, correct: "Changed" }, retry))).status).toBe(409);
  });

  it("guards plan and vision edits atomically and preserves separate review notes", async () => {
    const year = new Date().getFullYear() + 1;
    const yearMonth = year + "-03";
    const plan = { memberId, year, draftId: randomUUID(), characterGoal: "Patience", competencyGoal: "Cooking" };
    const vision = { memberId, yearMonth, draftId: randomUUID(), characterFocus: "Patience" };
    const created = await (await createPlan(submit(plan))).json();
    const recorded = await (await createVision(submit(vision))).json();
    expect((await createPlan(submit({ ...plan, draftId: randomUUID() }))).status).toBe(409);
    expect((await createVision(submit({ ...vision, draftId: randomUUID() }))).status).toBe(409);
    const planTarget = { planId: created.plan.id, memberId, year, expectedUpdatedAt: created.plan.updatedAt };
    for (const wrongTarget of [{ memberId: randomUUID() }, { year: year + 1 }]) {
      const wrongPlan = { ...planTarget, ...wrongTarget };
      expect((await updatePlan(submit({ ...wrongPlan, characterGoal: "Changed" }))).status).toBe(409);
      expect((await updatePlan(submit({ ...wrongPlan, characterGoal: plan.characterGoal },
        { "x-parrot-draft-retry": "1" }))).status).toBe(409);
    }
    const saves = await Promise.all(["Prayer", "Reading"].map(competencyGoal =>
      updatePlan(submit({ ...planTarget, competencyGoal }))));
    expect(saves.map(r => r.status).sort()).toEqual([200, 409]);
    const review = await createVision(submit({ memberId, yearMonth, reviewNotes: "Important notes" }));
    const { vision: reviewed } = await review.json();
    expect(reviewed.characterFocus).toBe("Patience");
    const patch = { visionId: reviewed.id, correct: "Keep trying" };
    expect((await updateVision(submit({ ...patch, expectedUpdatedAt: recorded.vision.updatedAt }))).status).toBe(409);
    const updated = await updateVision(submit({ ...patch, expectedUpdatedAt: reviewed.updatedAt }));
    expect((await updated.json()).vision).toMatchObject({ correct: "Keep trying", reviewNotes: "Important notes" });
  });

  it.each(features)("creates a complete $feature entry with one measured call per stage", async ({ feature, create, retry, stages }) => {
    invalidStage = undefined;
    const events = await readEvents(await create(request()));
    const operationId: string = events[0].entry.id;
    operationIds.push(operationId);
    expect(events.at(-1)?.type).toBe("done");
    const rows = await db.providerCallAttempt.findMany({ where: { feature, operationId } });
    expect(rows.map(row => row.stage).sort()).toEqual([...stages].sort());
    for (const row of rows) {
      expect(row).toMatchObject({ provider: "anthropic", returnedModel, inputTokens: 15, outputTokens: 4, thinkingTokens: 2 });
      expect(row.completedAt).toBeInstanceOf(Date);
    }
    const output = await db.journalEntryAI.findUniqueOrThrow({ where: { entryId: operationId } });
    for (const stage of stages) expect(output.modelInfo).toHaveProperty(`${stage}Model`, returnedModel);
    const attempts = transport.mock.calls.length;
    expect((await retry(request(), { params: Promise.resolve({ id: operationId }) })).status).toBe(409);
    expect(transport).toHaveBeenCalledTimes(attempts);
  });

  async function engagement(feature: string, entryId: string) {
    const rows = await db.$queryRaw<{ step: string }[]>`
      SELECT step FROM "AnalyticsEngagementEvent" WHERE feature = ${feature} AND "flowId" = ${entryId} AND channel = 'web' ORDER BY step
    `;
    return rows.map(row => row.step);
  }

  async function saveSuggestedPrayer(entryId: string) {
    const response = await addPrayer(new Request("http://localhost/api/prayer-tracker/requests", {
      method: "POST", body: JSON.stringify({ requestText: "Grow in patience", linkedToFamily: "household", linkedJournalEntryId: entryId }),
    }));
    expect(response.ok).toBe(true);
    return response.json();
  }

  it("links a ready Personal Journal reflection after its author joins a household", async () => {
    invalidStage = undefined;
    const member = await db.prayerMember.findFirstOrThrow({ where: { appwriteUserId: userId } });
    await db.prayerMember.update({ where: { id: member.id }, data: { appwriteUserId: null } });
    let entryId: string;
    try {
      const events = await readEvents(await createPersonal(request()));
      entryId = events[0].entry.id;
      operationIds.push(entryId);
      expect(events.at(-1)?.type).toBe("done");
      await expect(db.journalEntry.findUniqueOrThrow({ where: { id: entryId } })).resolves.toMatchObject({ spaceId: null });
    } finally {
      await db.prayerMember.update({ where: { id: member.id }, data: { appwriteUserId: userId } });
    }

    const [first, retry] = await Promise.all([saveSuggestedPrayer(entryId), saveSuggestedPrayer(entryId)]);
    expect(first).toMatchObject({ linkedJournalEntryId: entryId, linkedEntryType: "PERSONAL" });
    expect(retry.id).toBe(first.id);
    await db.prayerPersonalRequest.update({ where: { id: first.id }, data: { requestText: "Edited by my spouse" } });
    expect((await saveSuggestedPrayer(entryId)).id).toBe(first.id);
    expect(await db.prayerPersonalRequest.count({ where: { linkedJournalEntryId: entryId } })).toBe(1);
    expect(await engagement("personal_journal", entryId)).toEqual(["prayer_saved", "reflection_ready", "saved"]);
  });

  it("rejects suggestions from another member's private entry and another household's Heritage entry", async () => {
    const otherSpace = await db.prayerFamilySpace.create({
      data: { spaceName: "Other household", shareCode: randomUUID(), createdByUserId: userId },
    });
    const otherAuthor = await db.userProfile.create({ data: { appwriteUserId: randomUUID(), displayName: "Other author" } });
    try {
      const privateEntry = await db.journalEntry.create({
        data: { authorProfileId: otherAuthor.id, spaceId, entryType: "PERSONAL", entryText: text, tags: [] },
      });
      const heritage = await db.journalEntry.create({
        data: { authorProfileId: profileId, spaceId: otherSpace.id, entryType: "DISCIPLESHIP", entryText: text, tags: [] },
      });
      for (const id of [privateEntry.id, heritage.id, randomUUID()]) {
        const response = await addPrayer(new Request("http://localhost/api/prayer-tracker/requests", {
          method: "POST", body: JSON.stringify({ requestText: "Private", linkedJournalEntryId: id }),
        }));
        expect(response.status).toBe(409);
      }
    } finally {
      await db.journalEntry.deleteMany({ where: { OR: [{ authorProfileId: otherAuthor.id }, { spaceId: otherSpace.id }] } });
      await db.$executeRaw`DELETE FROM "AnalyticsAccountAction" WHERE "accountId" = ${otherAuthor.appwriteUserId}`;
      await db.userProfile.delete({ where: { id: otherAuthor.id } });
      await db.prayerFamilySpace.delete({ where: { id: otherSpace.id } });
    }
  });

  it.each(features)("recovers $feature and counts both attempts at the failed stage", async ({ feature, create, retry, failing, stage, stages }) => {
    invalidStage = failing;
    const events = await readEvents(await create(request()));
    const operationId: string = events[0].entry.id;
    operationIds.push(operationId);
    const first = await db.providerCallAttempt.findMany({ where: { feature, operationId } });
    expect(first).toHaveLength(stages.length);
    expect(first.find(row => row.stage === stage)).toMatchObject({ inputTokens: 15, outputTokens: 4, completedAt: null });
    expect(first.every(row => !row.completedAt)).toBe(true);

    expect(await engagement(feature, operationId)).toEqual(["saved"]);
    await saveSuggestedPrayer(operationId);
    expect(await engagement(feature, operationId)).toEqual(["saved"]);
    invalidStage = undefined;
    const retried = await readEvents(await retry(request(), { params: Promise.resolve({ id: operationId }) }));
    expect(retried.at(-1)?.type).toBe("done");
    const rows = await db.providerCallAttempt.findMany({ where: { feature, operationId } });
    expect(rows).toHaveLength(stages.length + 1);
    const repeated = rows.filter(row => row.stage === stage);
    expect(repeated).toHaveLength(2);
    expect(new Set(repeated.map(row => row.outcome)).size).toBe(2);
    expect(new Set(repeated.map(row => row.attemptId)).size).toBe(2);
    expect(rows.every(row => row.completedAt)).toBe(true);

    await saveSuggestedPrayer(operationId);
    await saveSuggestedPrayer(operationId);
    if (feature === "personal_journal") {
      const chatRequest = () => new Request("http://localhost/api/journal/continue-chat", {
        method: "POST", headers: { "Idempotency-Key": "engagement-fixture" },
      });
      for (let attempt = 0; attempt < 2; attempt++) {
        const response = await continueChat(chatRequest(), { params: Promise.resolve({ id: operationId }) });
        expect(response.ok).toBe(true);
        chatIds.push((await response.json()).chatId);
      }
      expect(await engagement(feature, operationId)).toEqual(["continued_chat", "prayer_saved", "reflection_ready", "saved"]);
    } else {
      const context = { params: Promise.resolve({ id: operationId }) };
      const edit = await editHeritageLog(context, { entryText: "A different observation." });
      expect((await readEvents(await retryHeritage(request(), context))).at(-1)?.type).toBe("done");
      expect(await engagement(feature, operationId)).toEqual(["prayer_saved", "reflection_ready", "saved"]);
      expect(await engagement(feature, edit.operationId!)).toEqual([]);
    }
  });

  async function newHeritageLog() {
    const log = await db.journalEntry.create({
      data: { spaceId, authorProfileId: profileId, subjectMemberId: memberId,
        entryType: "DISCIPLESHIP", entryText: text, category: "NURTURE", tags: [] },
    });
    operationIds.push(log.id);
    return { params: Promise.resolve({ id: log.id }) };
  }

  async function editHeritageLog(context: Awaited<ReturnType<typeof newHeritageLog>>, data: object) {
    const response = await editHeritage(new Request("http://localhost/api", {
      method: "PATCH", body: JSON.stringify(data),
    }), context);
    expect(response.status).toBe(200);
    const { heritageOperationId } = await db.journalEntry.findUniqueOrThrow({
      where: await context.params, select: { heritageOperationId: true },
    });
    if (heritageOperationId) operationIds.push(heritageOperationId);
    return { log: (await response.json()).log, operationId: heritageOperationId };
  }

  it("counts reviewed growth alongside correction and serializes simultaneous household reviews", async () => {
    invalidStage = undefined;
    const id = randomUUID();
    const context = { params: Promise.resolve({ id }) };
    operationIds.push(id);
    const stats = async () => {
      const response = await readPrayerFocus(new Request("http://localhost/api?memberId=" + memberId));
      expect(response.status).toBe(200);
      return (await response.json()).stats;
    };
    const initial = await stats();
    const events = await readEvents(await createHeritage(submit({
      draftId: id, memberId, category: "ADMONITION",
      entryText: "My son lied about the missing money, then told the truth and returned it to his brother.",
    })));
    expect(events.at(-1)).toMatchObject({ type: "done", call2: { tagReviewVersion: 0 } });
    expect(await stats()).toMatchObject({
      pendingTagReviews: initial.pendingTagReviews + 1, topVirtues: initial.topVirtues,
    });
    const before = transport.mock.calls.length;
    const tags = { circumstance: [], heartIssue: ["Dishonesty"], virtue: ["Honesty"], developmentalArea: [] };
    const review = () => editHeritage(new Request("http://localhost/api", {
      method: "PATCH", headers: { "x-parrot-log-revision": id },
      body: JSON.stringify({ tags, tagReviewVersion: 0 }),
    }), context);
    const results = await Promise.all([review(), review()]);
    expect(results.map(response => response.status).sort()).toEqual([200, 409]);
    const saved = await (await readHeritage(request(), context)).json();
    expect(saved.log).toMatchObject({
      revision: id, tags: ["Dishonesty", "Honesty"], generationStatus: "complete",
      aiOutput: { call1: events.at(-1).call1, call2: { ...events.at(-1).call2, tags, tagReviewVersion: 1 } },
    });
    expect(await stats()).toMatchObject({
      pendingTagReviews: initial.pendingTagReviews, topHeartIssues: expect.arrayContaining(["Dishonesty"]),
      topVirtues: expect.arrayContaining(["Honesty"]),
    });
    expect(transport).toHaveBeenCalledTimes(before);
  });

  it("allows only one Heritage retry through both checkpoints", async () => {
    invalidStage = undefined;
    const context = await newHeritageLog();
    const before = transport.mock.calls.length;
    const reflection = { ...journalResponses.summary, summary: "The saved reflection." };
    const suggestions = journalResponses.suggestedChildPrayerRequests;
    const slowCall1 = pauseNextResponse(reflection, "saved-call1-model");
    const slowCall2 = pauseNextResponse(suggestions, returnedModel);
    const first = await retryHeritage(request(), context);
    await slowCall1.started;
    try {
      expect((await retryHeritage(request(), context)).status).toBe(409);
      slowCall1.release();
      await slowCall2.started;
      const overlap = await retryHeritage(request(), context);
      expect(overlap.status).toBe(409);
      expect(await overlap.json()).toMatchObject({ generationStatus: "pending" });
    } finally {
      slowCall1.release();
      slowCall2.release();
    }
    const events = await readEvents(first);
    expect(events.at(-1)).toMatchObject({ type: "done", call1: reflection, call2: suggestions });
    const calls = transport.mock.calls.slice(before);
    expect(calls).toHaveLength(2);
    expect(JSON.parse(String(calls[1][1]?.body)).messages[0].content).toContain(reflection.summary);
    const log = await db.journalEntry.findUniqueOrThrow({ where: await context.params, include: { aiOutput: true } });
    expect(log.tags).toEqual(["Parenting", "Patience", "Social skills"]);
    expect(log.aiOutput).toMatchObject({ call1: reflection, call2: suggestions,
      modelInfo: { call1Model: "saved-call1-model", call2Model: returnedModel } });
  });

  it.each(features)("fences an expired $feature owner while another worker recovers the same entry", async ({ create, retry }) => {
    invalidStage = undefined;
    const id = randomUUID();
    operationIds.push(id);
    const overview = create === createPersonal ? journalResponses.title : journalResponses.summary;
    const input = { draftId: id, entryText: text, memberId, category: "NURTURE" };
    const context = { params: Promise.resolve({ id }) };
    const stale = pauseNextResponse(overview, "stale-model");
    const original = await create(submit(input));
    await stale.started;
    const replacement = pauseNextResponse(overview, returnedModel);
    let resumed: Response;
    try {
      await db.journalReflectionLease.update({ where: { entryId: id }, data: { expiresAt: new Date(0) } });
      expect((await readEvents(await create(submit(input))))[0].entry.generationStatus).toBe("failed");
      resumed = await retry(request(), context);
      await replacement.started;
      stale.release();
      expect((await readEvents(original)).at(-1)?.type).toBe("error");
      expect(await db.journalEntryAI.findUnique({ where: { entryId: id } })).toBeNull();
      expect((await retry(request(), context)).status).toBe(409);
    } finally {
      stale.release();
      replacement.release();
    }
    expect((await readEvents(resumed)).at(-1)?.type).toBe("done");
    expect(await db.journalReflectionLease.findUnique({ where: { entryId: id } })).toBeNull();
  });

  it.each(["call1", "call2"])("discards in-flight %s after a Heritage edit and retries from the edited input", async (stage) => {
    invalidStage = undefined;
    const context = await newHeritageLog();
    if (stage === "call2") {
      transport.mockImplementationOnce(async () => anthropicResponse(JSON.stringify(journalResponses.summary), "old-model"));
    }
    const pending = pauseNextResponse(stage === "call1" ? journalResponses.summary : journalResponses.suggestedChildPrayerRequests, "late-model");
    const stale = await retryHeritage(request(), context);
    await pending.started;
    const same = await editHeritageLog(context, { entryText: text });
    if (stage === "call2") expect(same.log.aiOutput.call1).toEqual(journalResponses.summary);
    const edit = stage === "call1" ? { category: "ADMONITION" } : { entryText: "A different observation." };
    const changed = await editHeritageLog(context, edit);
    expect(changed.log).toMatchObject({ ...edit, revision: changed.operationId, tags: [], aiOutput: null });

    const before = transport.mock.calls.length;
    const staleCard = await retryHeritage(submit({}, { "x-parrot-log-revision": (await context.params).id }), context);
    expect(staleCard.status).toBe(409);
    expect(transport).toHaveBeenCalledTimes(before);
    const retried = await readEvents(await retryHeritage(request(), context));
    expect(retried.at(-1)?.type).toBe("done");
    expect(retried.at(-1)?.entry.revision).toBe(changed.operationId);
    const calls = transport.mock.calls.slice(before);
    expect(calls).toHaveLength(2);
    for (const [, init] of calls) {
      const prompt = JSON.parse(String(init?.body)).messages[0].content;
      expect(prompt.toLowerCase()).toContain(Object.values(edit)[0].toLowerCase());
    }
    pending.release();
    expect((await readEvents(stale)).at(-1)?.type).toBe("error");
    const saved = await db.journalEntryAI.findUniqueOrThrow({ where: { entryId: (await context.params).id } });
    expect(saved.modelInfo).toMatchObject({ call1Model: returnedModel, call2Model: returnedModel });
    const changedAgain = await editHeritageLog(context, { entryText: "Another edit." });
    expect(changedAgain.log).toMatchObject({ tags: [], aiOutput: null });
  });

  it("counts an edited Heritage log as a separate operation and resumes that revision on retry", async () => {
    invalidStage = undefined;
    const context = await newHeritageLog();
    const { id } = await context.params;
    expect((await readEvents(await retryHeritage(request(), context))).at(-1)?.type).toBe("done");

    const edit = { entryText: "A new observation about our family." };
    const revision = await editHeritageLog(context, edit);
    expect(revision.operationId).toEqual(expect.any(String));
    expect(revision.operationId).not.toBe(id);
    invalidStage = "suggestedChildPrayerRequests";
    expect((await readEvents(await retryHeritage(request(), context))).at(-1)?.type).toBe("error");
    const attempts = (operationId: string) => db.providerCallAttempt.findMany({ where: { operationId } });
    const original = await attempts(id);
    expect(original).toHaveLength(2);
    expect(original.every(row => row.completedAt)).toBe(true);
    const failed = await attempts(revision.operationId!);
    expect(failed.map(row => row.stage).sort()).toEqual(["call1", "call2"]);
    expect(failed.every(row => row.completedAt === null && row.outputTokens === 4)).toBe(true);

    expect((await editHeritageLog(context, edit)).operationId).toBe(revision.operationId);
    invalidStage = undefined;
    expect((await readEvents(await retryHeritage(request(), context))).at(-1)?.type).toBe("done");
    const completed = await attempts(revision.operationId!);
    expect(completed.map(row => row.stage).sort()).toEqual(["call1", "call2", "call2"]);
    expect(completed.every(row => row.completedAt)).toBe(true);
    expect(await attempts(id)).toHaveLength(2);
  });

  it("persists Hydrogen usage once across devotional generation and a cache hit", async () => {
    const future = new Date(Date.UTC(2200 + Math.floor(Math.random() * 900), 3, 12, 15));
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(future);
    const id = getDevotionalId(future);
    expect(await db.parrotDevotionals.count({ where: { devotional_id: id } })).toBe(0);
    savedDevotionalId = id;
    const before = transport.mock.calls.length;
    expect(await (await readDevotional()).json()).toEqual({ ...devotional, readingId: id });
    expect(await (await readDevotional()).json()).toEqual({ ...devotional, readingId: id });
    expect(transport).toHaveBeenCalledTimes(before + 1);
    const operationId = createHash("sha256").update(id).digest("hex");
    operationIds.push(operationId);
    const rows = await db.providerCallAttempt.findMany({ where: { feature: "daily_devotional", operationId } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ provider: "gemini", returnedModel: "gemini-4-hydrogen", promptTokens: 36,
      candidateTokens: 5, outputTokens: 24, thinkingTokens: 19, providerTotalTokens: 60 });
    expect(rows[0].completedAt).toBeInstanceOf(Date);
  });
});
