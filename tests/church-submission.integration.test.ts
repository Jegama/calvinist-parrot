import { randomUUID } from "node:crypto";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as check } from "@/app/api/churches/check/route";
import { POST as publicPost } from "@/app/api/churches/route";
import { POST as webPost } from "@/app/api/web/churches/route";
import { GET as status } from "@/app/api/web/churches/status/route";
import * as submission from "@/lib/church-evaluation/submission";
import { createAppPrismaClient } from "@/lib/prisma-client";
import { normalizedCore, rawEvaluation } from "@/tests/fixtures/church-evaluation";

if (process.env.RUN_DATABASE_INTEGRATION_TESTS === "1") config();
const databaseUrl = process.env.CI ? process.env.DATABASE_URL
  : process.env.RUN_DATABASE_INTEGRATION_TESTS === "1" ? process.env.TEST_DATABASE_URL : undefined;

let db: ReturnType<typeof createAppPrismaClient>;
const { extract, admin, after } = vi.hoisted(() => ({ extract: vi.fn(), admin: vi.fn(), after: vi.fn() }));
vi.mock("next/server", async load => ({ ...await load<typeof import("next/server")>(), after }));
vi.mock("@/lib/prisma", () => ({ get default() { return db; } }));
vi.mock("@/lib/auth", () => ({ getAuthenticatedUser: async () => null }));
vi.mock("@/lib/admin", () => ({ isServerAdminUser: admin }));
vi.mock("@/utils/churchEvaluation", async () => ({
  ...await import("@/lib/church-evaluation/persistence"),
  extractChurchEvaluation: extract,
  postProcessEvaluation: () => ({ normalizedCore, badges: [], coreOnSiteCount: 10, coverageRatio: 1, status: "recommended" }),
}));

const domain = `${randomUUID()}.example`;
const cityUrl = `http://www.${domain}/visit?city=Austin`;
const direct = domain.toUpperCase();
const result = { ...rawEvaluation, church: { ...rawEvaluation.church, website: cityUrl, addresses: [] } };

function post(website: string, forceReEvaluate = false, background = false) {
  return new Request("https://app.example/api/churches", {
    method: "POST", body: JSON.stringify({ website, forceReEvaluate }),
    headers: background ? { Prefer: "respond-async" } : {},
  });
}

async function lookup(website: string, join = false) {
  const response = await check(new Request(`https://app.example/api/churches/check?website=${encodeURIComponent(website)}`, {
    headers: join ? { "X-Church-Progress": "join" } : {},
  }));
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  return response.json();
}

async function readStatus(operationId: string, receipt?: string, website = direct, expected = 200) {
  const url = new URL("https://app.example/api/web/churches/status");
  url.searchParams.set("operationId", operationId);
  url.searchParams.set("website", website);
  const response = await status(new Request(url, {
    headers: receipt ? { "X-Church-Receipt": receipt } : {},
  }));
  expect(response.status).toBe(expected);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  return response.json();
}

describe.skipIf(!databaseUrl)("Church Finder submission across clients", () => {
  beforeAll(() => { db = createAppPrismaClient(databaseUrl!); });
  beforeEach(() => {
    extract.mockReset().mockResolvedValue(result);
    after.mockReset();
    admin.mockReturnValue(false);
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    const where = { domain: { in: [domain, `www.${domain}`] } };
    await db.churchSubmission.deleteMany({ where });
    await db.churchSubmissionProgress.deleteMany({ where });
    await db.church.deleteMany({ where: { website: { contains: domain } } });
  });
  afterAll(async () => { await db.$disconnect(); });

  it("reads an already-normalized domain without stripping a second www prefix", async () => {
    const canonical = `www.${domain}`;
    const response = await webPost(post(`https://www.${canonical}/`, false, true));
    const { operationId, receipt } = await response.json();
    expect(await readStatus(operationId, receipt, canonical)).toMatchObject({ status: "pending" });
    await readStatus(operationId, receipt, domain, 404);
  });

  it("publishes actual work after acceptance and grants a receipt only to active participants", async () => {
    const response = await webPost(post(cityUrl, false, true));
    expect(response.status).toBe(202);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const accepted = await response.json();
    const { operationId, receipt, startedAt } = accepted;
    const base = { operationId, startedAt };
    const pending = { exists: false, pending: true, operationId };
    expect(receipt).not.toBe(operationId);
    expect(accepted).toEqual({ ...base, status: "pending", stage: null, receipt });
    expect(extract).not.toHaveBeenCalled();
    expect(await lookup(direct)).toEqual(pending);
    expect(await lookup(direct, true)).toEqual({ ...pending, receipt });
    const conflict = await webPost(post(direct, false, true));
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toEqual({ ...pending, error: expect.any(String) });
    expect(after).toHaveBeenCalledOnce();
    expect(await readStatus(operationId, receipt)).toEqual({ ...base, status: "pending", stage: null });
    const hidden = { error: "Church evaluation not found" };
    expect(await readStatus(operationId, undefined, direct, 404)).toEqual(hidden);
    expect(await readStatus(operationId, operationId, direct, 404)).toEqual(hidden);
    expect(await readStatus(operationId, receipt, "other.example", 404)).toEqual(hidden);
    expect(await readStatus(randomUUID(), receipt, direct, 404)).toEqual(hidden);
    expect(await readStatus("bad-id", receipt, direct, 404)).toEqual(hidden);

    const stages: unknown[] = [];
    const report = submission.reportStage;
    vi.spyOn(submission, "reportStage").mockImplementation(async (id, stage) => {
      await report(id, stage);
      stages.push(await readStatus(id, receipt));
    });
    extract.mockImplementationOnce(async (_, { onStage }) => {
      await onStage("reading");
      await onStage("reviewing");
      return result;
    });
    await after.mock.calls[0][0]();
    expect(stages).toEqual(["reading", "reviewing", "saving"].map(stage => ({ ...base, status: "pending", stage })));
    const listing = await lookup(direct, true);
    expect(listing).toEqual({ exists: true, churchId: expect.any(String) });
    expect(await readStatus(operationId, receipt)).toEqual({ ...base, status: "saved", churchId: listing.churchId });
    expect(await readStatus(operationId, randomUUID(), direct, 404)).toEqual(hidden);
    expect(await db.churchEvaluation.count({ where: { id: operationId, churchId: listing.churchId } })).toBe(1);
    expect(await db.churchSubmissionProgress.findFirst({ where: { operationId } })).toMatchObject({
      domain, startedAt: new Date(startedAt),
    });
  });

  it("remembers a failed attempt across retry without returning its provider message or a newer result", async () => {
    const first = await webPost(post(direct, false, true));
    const { operationId, startedAt, receipt } = await first.json();
    extract.mockRejectedValueOnce(new Error("private provider response"));
    await after.mock.calls[0][0]();
    const failed = { operationId, startedAt, status: "failed" };
    expect(await lookup(direct, true)).toEqual({ exists: false });
    expect(await readStatus(operationId, receipt)).toEqual(failed);
    const next = await webPost(post(cityUrl, false, true));
    const retry = await next.json();
    expect(retry.operationId).not.toBe(operationId);
    expect(retry.receipt).not.toBe(receipt);
    expect(await readStatus(operationId, receipt)).toEqual(failed);
    await after.mock.calls[1][0]();
    expect(await readStatus(retry.operationId, retry.receipt)).toMatchObject({ status: "saved" });
    expect(await readStatus(operationId, receipt)).toEqual(failed);
  });

  it("shares the accepted operation between both routes and recovers the result after a lost reply", async () => {
    const ready = Promise.withResolvers<typeof result>();
    extract.mockReturnValueOnce(ready.promise);
    const first = webPost(post(cityUrl));
    try {
      await vi.waitFor(() => expect(extract).toHaveBeenCalledOnce(), { timeout: 3000 });
      const [url, { operation }] = extract.mock.calls[0];
      expect(url).toBe(cityUrl);
      const pending = { exists: false, pending: true, operationId: operation.operationId };
      expect(await lookup(direct)).toEqual(pending);
      const others = await Promise.all([publicPost(post(direct)), webPost(post(`https://${domain}./info#visit`))]);
      for (const response of others) {
        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject(pending);
      }
    } finally {
      ready.resolve(result);
      await first;
    }
    const response = await first;
    expect(response.status).toBe(200);
    const saved = await response.json();
    expect(saved.evaluation.id).toBe(extract.mock.calls[0][1].operation.operationId);
    const existing = { exists: true, churchId: saved.id };
    expect(await lookup(direct)).toEqual(existing);
    expect(await (await publicPost(post(direct))).json()).toMatchObject(existing);
    expect(extract).toHaveBeenCalledOnce();
    expect(await db.church.count({ where: { website: { contains: domain } } })).toBe(1);
    expect(await db.churchEvaluation.count({ where: { churchId: saved.id } })).toBe(1);
    expect(await db.churchSubmission.findUnique({ where: { domain } })).toBeNull();
  });

  it("prevents an expired worker from saving or removing its replacement", async () => {
    const ready = Promise.withResolvers<typeof result>();
    extract.mockReturnValueOnce(ready.promise);
    const stale = publicPost(post(direct));
    const replacement = randomUUID();
    try {
      await vi.waitFor(() => expect(extract).toHaveBeenCalledOnce(), { timeout: 3000 });
      const joined = await lookup(direct, true);
      await db.churchSubmission.update({ where: { domain }, data: { startedAt: new Date(0) } });
      expect(await lookup(direct, true)).toEqual({ exists: false });
      expect(await readStatus(joined.operationId, joined.receipt)).toMatchObject({ status: "failed" });
      expect(await submission.claimSubmission({ url: cityUrl, domain }, replacement, false)).toBeTruthy();
    } finally {
      ready.resolve(result);
      await stale;
    }
    expect((await stale).ok).toBe(false);
    expect(await lookup(cityUrl)).toEqual({ exists: false, pending: true, operationId: replacement });
    expect(await db.church.count({ where: { website: { contains: domain } } })).toBe(0);
  });

  it("prefers exact legacy listings and keeps the original URL on admin re-evaluation", async () => {
    const create = (website: string) => db.church.create({ data: { website, name: "Test", denominationSignals: [] } });
    const a = await create(`https://${domain}/a`);
    const b = await create(cityUrl);
    expect(await lookup(a.website)).toEqual({ exists: true, churchId: a.id });
    expect(await lookup(`https://${domain}/visit/`)).toEqual({ exists: true, churchId: b.id });
    expect(await lookup(`east.${domain}`)).toEqual({ exists: false });
    expect((await webPost(post(cityUrl, true))).status).toBe(403);
    expect(extract).not.toHaveBeenCalled();
    admin.mockReturnValue(true);
    const forced = await webPost(post(cityUrl, true, true));
    expect(forced.status).toBe(200);
    expect(await forced.json()).toMatchObject({ id: b.id, website: cityUrl });
    expect(extract.mock.calls[0][0]).toBe(cityUrl);
    expect(await db.churchEvaluation.count({ where: { churchId: a.id } })).toBe(0);
  });
});
