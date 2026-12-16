import { randomUUID } from "node:crypto";
import { config } from "dotenv";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as check } from "@/app/api/churches/check/route";
import { POST as publicPost } from "@/app/api/churches/route";
import { POST as webPost } from "@/app/api/web/churches/route";
import { claimSubmission } from "@/lib/church-evaluation/submission";
import { createAppPrismaClient } from "@/lib/prisma-client";
import { normalizedCore, rawEvaluation } from "@/tests/fixtures/church-evaluation";

if (process.env.RUN_DATABASE_INTEGRATION_TESTS === "1") config();
const databaseUrl = process.env.CI ? process.env.DATABASE_URL
  : process.env.RUN_DATABASE_INTEGRATION_TESTS === "1" ? process.env.TEST_DATABASE_URL : undefined;

let db: ReturnType<typeof createAppPrismaClient>;
const { extract, admin } = vi.hoisted(() => ({ extract: vi.fn(), admin: vi.fn() }));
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

function post(website: string, forceReEvaluate = false) {
  return new Request("https://app.example/api/churches", {
    method: "POST", body: JSON.stringify({ website, forceReEvaluate }),
  });
}

async function lookup(website: string) {
  const response = await check(new Request(`https://app.example/api/churches/check?website=${encodeURIComponent(website)}`));
  expect(response.status).toBe(200);
  return response.json();
}

describe.skipIf(!databaseUrl)("Church Finder submission across clients", () => {
  beforeAll(() => { db = createAppPrismaClient(databaseUrl!); });
  beforeEach(() => {
    extract.mockReset().mockResolvedValue(result);
    admin.mockReturnValue(false);
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await db.churchSubmission.deleteMany({ where: { domain } });
    await db.church.deleteMany({ where: { website: { contains: domain } } });
  });
  afterAll(async () => { await db.$disconnect(); });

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
      await db.churchSubmission.update({ where: { domain }, data: { startedAt: new Date(0) } });
      expect(await lookup(direct)).toEqual({ exists: false });
      expect(await claimSubmission(domain, replacement)).toBe(1);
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
    const forced = await webPost(post(cityUrl, true));
    expect(forced.status).toBe(200);
    expect(await forced.json()).toMatchObject({ id: b.id, website: cityUrl });
    expect(extract.mock.calls[0][0]).toBe(cityUrl);
    expect(await db.churchEvaluation.count({ where: { churchId: a.id } })).toBe(0);
  });
});
