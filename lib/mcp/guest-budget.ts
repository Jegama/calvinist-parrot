import type { UsageAttempt } from "@/lib/provider-usage";

const dailyBudgetCents = 1_000;
const exhausted = "The shared guest chat budget is at capacity. Try again later or after the next UTC midnight.";
const unavailable = "Guest chat spending limits are temporarily unavailable. Try again later.";

// Upper bounds for one standard text request, using the same tariffs as
// analytics_priced_model_attempt. Include long-input and cache-write premiums.
// Custom model overrides need a verified bound before anonymous use.
const reservationCents: Record<string, number | undefined> = {
  "anthropic/claude-haiku-5-5": 110, // 1,048,576 input at $1/M + 16,384 output at $2.50/M
  "openai/gpt-6-luna": 63,          // 1,050,000 input at $0.50/M + 128,000 output at $0.75/M
  // Bound even a full cache write at $1.875/M plus 65,536 output at $7.50/M.
  "gemini/gemini-helium": 246,
  "gemini/gemini-4-hydrogen": 246,
};

export function mcpGuestBudgetMessage(message: string) {
  return message === exhausted || message === unavailable ? message : undefined;
}

class GuestBudgetError extends Error {
  // LangChain stops retrying locally denied attempts on this standard error code.
  readonly code = "insufficient_quota";
}

export async function reserveMcpGuestAttempt(attempt: UsageAttempt) {
  const reserve = reservationCents[`${attempt.provider}/${attempt.requestedModel}`];
  if (reserve === undefined) throw new GuestBudgetError(unavailable);

  try {
    const { default: db } = await import("@/lib/prisma");
    const admitted = await db.$transaction(async tx => {
      // The next statement sees all committed reservations made by earlier
      // callers, even when both Vercel instances arrived at the same instant.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('parrot-mcp-guest-model-budget', 0))`;
      return tx.$executeRaw`
        INSERT INTO "ProviderCallAttempt" ("attemptId", "operationId", feature, stage, provider, "requestedModel",
                 modality, channel, environment, "startedAt", "isRetry", outcome, "durationMs", "mcpGuestReserveCents")
        SELECT ${attempt.attemptId}::uuid, ${attempt.operationId}, ${attempt.feature}, ${attempt.stage},
               ${attempt.provider}, ${attempt.requestedModel}, ${attempt.modality}, 'mcp', ${attempt.environment},
               date_trunc('milliseconds', statement_timestamp()), ${attempt.isRetry}, 'started', 0, ${reserve}
        FROM "ProviderCallAttempt" a
        LEFT JOIN analytics_priced_model_attempt p ON p."attemptId" = a."attemptId" AND p.outcome = 'success'
        WHERE a."mcpGuestReserveCents" IS NOT NULL
          AND a."startedAt" >= date_trunc('day', statement_timestamp(), 'UTC')
        -- Gemini does not yet report writes separately. From the start of paid
        -- writes, allow for the 25% premium on all uncached input when settling.
        HAVING COALESCE(sum(COALESCE(
          p.usd * 100 + CASE WHEN p.provider = 'gemini' AND p."startedAt" >= TIMESTAMPTZ '2027-01-12 00:00:00+00'
            THEN p."inputTokens" * 0.375 / 10000 ELSE 0 END,
          a."mcpGuestReserveCents"
        )), 0) + ${reserve} <= ${dailyBudgetCents}`;
    }, { isolationLevel: "ReadCommitted" });
    if (admitted === 0) throw new GuestBudgetError(exhausted);
  } catch (error) {
    if (error instanceof GuestBudgetError) throw error;
    // No model request can leave this instance without a committed reservation.
    throw new GuestBudgetError(unavailable);
  }
}
