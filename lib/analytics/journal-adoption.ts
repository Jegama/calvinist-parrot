import { Prisma } from "@prisma/client";
import { adoptionCohorts, signupRecords, weekMs } from "./adoption";
import { displayPilotEnd, displayPilotStart } from "./journal-display-window";
import type { AccountRegistration } from "./registrations";
import type { ReportingWindow } from "./period";

// #124 began writing the prerequisite saved event in the production app.
// Its deployment followed the production completion trigger by ~100 seconds.
const readyDeployment = new Date("2026-11-26T01:32:56.494Z");

// The engagement primary key gives one web readiness time per entry, even
// after regeneration. A later last day therefore requires a different entry.
// Resolve the same first entry for both the browser check and the report.
function personalReflections(accounts: AccountRegistration[], cutoff: Date) {
  return Prisma.sql`
    SELECT DISTINCT ON (signup.id) signup.id, signup.registered, ready."flowId",
           ready."occurredAt" AS first, max(ready."occurredAt") OVER (PARTITION BY signup.id) AS last
    FROM ${signupRecords(accounts)}
    JOIN "userProfile" profile ON profile."appwriteUserId" = signup.id
    JOIN "journalEntry" entry ON entry."authorProfileId" = profile.id AND entry."entryType" = 'PERSONAL'
    JOIN "AnalyticsEngagementEvent" ready ON ready."flowId" = entry.id
    WHERE ready.feature = 'personal_journal' AND ready.step = 'reflection_ready' AND ready.channel = 'web'
      AND ready."occurredAt" >= signup.registered
      AND ready."occurredAt" < signup.registered + interval '720 hours'
      AND ready."occurredAt" < ${cutoff}::timestamptz
    ORDER BY signup.id, ready."occurredAt", ready."flowId"`;
}

const displaySteps = Prisma.sql`('pilot_display_original', 'pilot_display_return')`;

export function recordFirstDisplay(
  db: Pick<Prisma.TransactionClient, "$executeRaw">, account: AccountRegistration,
  entryId: string, visit: "original" | "return", observedAt: Date,
) {
  return db.$executeRaw`
    WITH reflection AS (${personalReflections([account], displayPilotEnd)})
    INSERT INTO "AnalyticsEngagementEvent" (feature, step, channel, "flowId", "occurredAt")
    SELECT 'personal_journal', ${"pilot_display_" + visit}, 'web', "flowId", ${observedAt}::timestamptz FROM reflection
    WHERE "flowId" = ${entryId} AND first < registered + interval '168 hours'
      AND first <= ${observedAt}::timestamptz
      AND NOT EXISTS (
        SELECT 1 FROM "AnalyticsEngagementEvent" seen
        WHERE seen.feature = 'personal_journal' AND seen.channel = 'web'
          AND seen."flowId" = reflection."flowId" AND seen.step IN ${displaySteps}
          AND seen."occurredAt" <= ${observedAt}::timestamptz
      )
    ON CONFLICT (feature, step, channel, "flowId") DO UPDATE SET "occurredAt" = EXCLUDED."occurredAt"
    WHERE "AnalyticsEngagementEvent"."occurredAt" > EXCLUDED."occurredAt"`;
}

type Reflection = {
  id: string; registered: Date; first: Date; last: Date;
  display: "pilot_display_original" | "pilot_display_return" | null;
};

export async function getJournalAdoption(
  db: Pick<Prisma.TransactionClient, "$queryRaw">, window: ReportingWindow, accounts: AccountRegistration[],
  migration: Date, displayFrom: Date | null,
) {
  const coverage = new Date(Math.max(+readyDeployment, +migration));
  const covered = accounts.filter(a => a.registeredAt >= coverage);
  const until = new Date(Math.min(+displayPilotEnd, +window.end));
  // Two concurrent tabs can report different steps. Take only the earliest
  // observation on the qualifying first entry, never a subsequent reopen.
  const reflections = await db.$queryRaw<Reflection[]>`
    WITH reflections AS (${personalReflections(covered, window.end)})
    SELECT r.id, r.registered, r.first, r.last, seen.step AS display
    FROM reflections r LEFT JOIN LATERAL (
      SELECT step FROM "AnalyticsEngagementEvent"
      WHERE feature = 'personal_journal' AND channel = 'web' AND "flowId" = r."flowId"
        AND step IN ${displaySteps} AND "occurredAt" >= r.first AND "occurredAt" < ${until}::timestamptz
      ORDER BY "occurredAt", step LIMIT 1
    ) seen ON TRUE`;
  const cohorts = adoptionCohorts(accounts, new Map(reflections.map(row => [row.id, row])), coverage, window.end);
  const from = displayFrom && new Date(Math.max(+displayFrom, +displayPilotStart, +coverage, +window.start));
  const display = from && from < until
    ? { from: from.toISOString(), until: until.toISOString(), total: 0, original: 0, onReturn: 0, unobserved: 0 } : null;
  if (display && from) {
    // Observe delivery as soon as a qualifying reflection exists, even if
    // the signup's seven-day adoption denominator is still pending.
    for (const row of reflections) {
      if (row.registered < from || row.first >= until || +row.first >= +row.registered + weekMs) continue;
      display.total++;
      if (row.display === "pilot_display_original") display.original++;
      else if (row.display === "pilot_display_return") display.onReturn++;
      else display.unobserved++;
    }
  }
  return { coverageFrom: coverage.toISOString(), cohorts, display };
}
