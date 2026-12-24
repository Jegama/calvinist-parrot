import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "@prisma/client";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { consumeMcpCallerLimit } from "@/lib/mcp/limits";
import { reserveMcpGuestAttempt } from "@/lib/mcp/guest-budget";
import { startUsageAttempt } from "@/lib/provider-usage";

if (process.env.RUN_DATABASE_INTEGRATION_TESTS === "1") config();
const databaseUrl = process.env.CI ? process.env.DATABASE_URL :
  process.env.RUN_DATABASE_INTEGRATION_TESTS === "1" ? process.env.TEST_DATABASE_URL : undefined;
let db: typeof import("@/lib/prisma").default;

describe.skipIf(!databaseUrl)("MCP per-caller rate limits", () => {
  const schema = `mcp_quota_${randomUUID().replaceAll("-", "")}`;
  let setup: PrismaClient;
  beforeAll(async () => {
    setup = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
    await setup.$executeRaw`CREATE SCHEMA ${Prisma.raw(schema)}`;
    await setup.$executeRaw`CREATE TABLE ${Prisma.raw(schema)}."McpQuotaBucket" (LIKE public."McpQuotaBucket" INCLUDING ALL)`;
    await setup.$executeRaw`CREATE TABLE ${Prisma.raw(schema)}."ProviderCallAttempt" (LIKE public."ProviderCallAttempt" INCLUDING ALL)`;
    const connection = new URL(databaseUrl!);
    connection.searchParams.set("options", `-c search_path=${schema}`);
    vi.stubEnv("DATABASE_URL", connection.toString());
    db = (await import("@/lib/prisma")).default;
    // Run the deployed tariff definition against only this suite's receipt rows.
    const [view] = await setup.$queryRaw<{ definition: string }[]>`
      SELECT pg_get_viewdef('public.analytics_priced_model_attempt'::regclass) AS definition`;
    await db.$executeRaw`CREATE VIEW analytics_priced_model_attempt AS ${Prisma.raw(view.definition)}`;
  });
  afterAll(async () => {
    await db?.$disconnect();
    await setup.$executeRaw`DROP SCHEMA ${Prisma.raw(schema)} CASCADE`;
    await setup.$disconnect();
    vi.unstubAllEnvs();
  });

  it("reserves guest spend across networks, settles known receipts and counts incomplete attempts at full exposure", async () => {
    const attempt = () => startUsageAttempt(
      { feature: "chat", stage: "agent", operationId: randomUUID() }, { provider: "gemini", model: "gemini-helium" },
    );
    const admit = () => reserveMcpGuestAttempt(attempt());
    // Five simultaneous $2.46 worst-case requests exceed the $10 UTC-day cap.
    const burst = await Promise.allSettled(Array.from({ length: 5 }, admit));
    expect(burst.filter(result => result.status === "fulfilled")).toHaveLength(4);
    await expect(admit()).rejects.toThrow("guest chat budget");
    const rows = await db.$queryRaw<{ attemptId: string; mcpGuestReserveCents: number }[]>`
      SELECT "attemptId", "mcpGuestReserveCents" FROM "ProviderCallAttempt"`;
    expect(rows).toHaveLength(4);
    expect(rows.every(row => row.mcpGuestReserveCents === 246)).toBe(true);

    // Even an error with some reported tokens or an unpriced success keeps its reservation.
    await db.$executeRaw`UPDATE "ProviderCallAttempt" SET outcome = 'provider_error', "inputTokens" = 22, "outputTokens" = 1`;
    await db.$executeRaw`UPDATE "ProviderCallAttempt" SET outcome = 'success', "outputTokens" = NULL WHERE "attemptId" = ${rows[0].attemptId}::uuid`;
    await expect(admit()).rejects.toThrow("guest chat budget");
    // Three outstanding reservations plus the next one leave $0.16. A $0.15
    // input could cost $0.1875 once Gemini starts charging for cache writes.
    await db.$executeRaw`UPDATE "ProviderCallAttempt" SET "inputTokens" = 100000, "outputTokens" = 0,
      "startedAt" = GREATEST(CURRENT_TIMESTAMP, TIMESTAMPTZ '2027-01-12 00:00:00+00')
      WHERE "attemptId" = ${rows[0].attemptId}::uuid`;
    await expect(admit()).rejects.toThrow("guest chat budget");
    await db.$executeRaw`UPDATE "ProviderCallAttempt" SET "startedAt" = CURRENT_TIMESTAMP, "inputTokens" = 6424,
      "outputTokens" = 1507 WHERE "attemptId" = ${rows[0].attemptId}::uuid`;
    await expect(admit()).resolves.toBeUndefined();
    await expect(admit()).rejects.toThrow("guest chat budget");

    // Historical reservations and unrelated provider receipts cannot close today's guest budget.
    await db.$executeRaw`UPDATE "ProviderCallAttempt" SET "startedAt" = CURRENT_TIMESTAMP - interval '1 day'`;
    await expect(admit()).resolves.toBeUndefined();
  });

  it.each([
    { kind: "guest_chat", maximum: 20 },
    { kind: "account_chat", maximum: 20 },
  ] as const)("admits $maximum concurrent $kind requests per caller", async ({ kind, maximum }) => {
    const caller = randomUUID();
    const burst = await Promise.allSettled(Array.from({ length: maximum + 2 }, () => consumeMcpCallerLimit(caller, kind)));
    expect(burst.filter(result => result.status === "fulfilled")).toHaveLength(maximum);
    for (const result of burst) {
      if (result.status === "rejected") expect(result.reason).toMatchObject({ status: 429 });
    }
    await expect(consumeMcpCallerLimit(caller, "directory")).resolves.toBeUndefined();
    await expect(consumeMcpCallerLimit(randomUUID(), kind)).resolves.toBeUndefined();
  });
});
