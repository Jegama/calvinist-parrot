import { randomUUID } from "node:crypto";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { config } from "dotenv";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { recordUsageAttempt, startUsageAttempt } from "@/lib/provider-usage";

if (process.env.RUN_DATABASE_INTEGRATION_TESTS === "1") config();
const databaseUrl = process.env.CI ? process.env.DATABASE_URL
  : process.env.RUN_DATABASE_INTEGRATION_TESTS === "1" ? process.env.TEST_DATABASE_URL : undefined;
let client: PrismaClient;
vi.mock("@/lib/prisma", () => ({ get default() { return client; } }));

describe.skipIf(!databaseUrl)("evaluation receipt delivery and dated pricing", () => {
  const context = { feature: "church", stage: "basic_fields", channel: "web", operationId: randomUUID() } as const;
  const counters = { promptTokenCount: 150000, cachedContentTokenCount: 35000, candidatesTokenCount: 200 };

  beforeAll(() => { client = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) }); });
  afterAll(async () => {
    await client.providerCallAttempt.deleteMany({ where: { operationId: context.operationId } });
    await client.$disconnect();
  });

  it("keeps the chat pricing columns in place and appends the evaluation fields", async () => {
    const columns = await client.$queryRaw<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'analytics_priced_provider_attempt'
      ORDER BY ordinal_position
    `;
    expect(columns.map(row => row.column_name)).toEqual([
      "attemptId", "operationId", "feature", "stage", "startedAt", "durationMs", "environment",
      "provider", "requestedModel", "returnedModel", "serviceTier", "outcome", "completedAt",
      "inputTokens", "cacheReadTokens", "cacheWriteTokens", "cacheWrite5mTokens", "cacheWrite1hTokens",
      "outputTokens", "thinkingTokens", "toolUsePromptTokens", "providerTotalTokens", "promptTokens",
      "candidateTokens", "usd", "isRetry", "cacheWrite30mTokens", "cacheWrite12hTokens",
      "channel", "preset", "modality", "audioInputTokens", "billingUnit", "quantity",
    ]);
  });

  it.each([
    ["gemini-4-hydrogen", "2026-11-21"],
    ["gemini-helium", "2026-12-18"],
  ])("preserves replayed %s receipts and starts pricing on %s", async (model, date) => {
    const spec = { provider: "gemini", model } as const;
    const startedAt = new Date(`${date}T00:00:00Z`);
    const prior = { ...startUsageAttempt(context, spec), startedAt: new Date(+startedAt - 1) };
    const current = { ...startUsageAttempt(context, spec), startedAt };
    await recordUsageAttempt(prior, "success", 100, spec.model, counters);
    await Promise.all([
      recordUsageAttempt(current, "started", 0),
      recordUsageAttempt(current, "received", 100, spec.model, counters),
    ]);
    expect(await client.providerCallAttempt.findUniqueOrThrow({ where: { attemptId: current.attemptId } }))
      .toMatchObject({ outcome: "received", inputTokens: 115000 });
    await recordUsageAttempt(current, "invalid_output", 100, spec.model, counters);
    await recordUsageAttempt(current, "started", 0);
    await recordUsageAttempt(current, "received", 100, spec.model, counters);
    const rows = await client.$queryRaw<{ outcome: string; spend: number | null }[]>`
      SELECT outcome, usd::float8 AS spend FROM analytics_priced_provider_attempt
      WHERE "operationId" = ${context.operationId} AND "requestedModel" = ${model} ORDER BY "startedAt"
    `;
    expect(rows).toEqual([
      { outcome: "success", spend: null },
      { outcome: "invalid_output", spend: (115000 * 1.5 + 35000 * 0.075 + 200 * 7.5) / 1000000 },
    ]);
  });
});
