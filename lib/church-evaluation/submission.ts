import { Prisma, type ChurchSubmissionStage } from "@prisma/client";
import prisma from "@/lib/prisma";
import { normalizeChurchWebsite, type ChurchCheck, type ChurchWebsite } from "./website";

// Both POST routes end after 300 seconds. A crashed run should not block retries forever.
const active = Prisma.sql`"ChurchSubmission"."startedAt" > clock_timestamp() - interval '310 seconds'`;

// Publish a joinable claim only once the directory recheck and receipt are ready.
export async function claimSubmission(site: ChurchWebsite, operationId: string, forceReEvaluate: boolean) {
  return prisma.$transaction(async tx => {
    const [claim] = await tx.$queryRaw<{ startedAt: Date }[]>`
      INSERT INTO "ChurchSubmission" ("domain", "operationId")
      VALUES (${site.domain}, ${operationId}::uuid)
      ON CONFLICT ("domain") DO UPDATE
      SET "operationId" = EXCLUDED."operationId", "startedAt" = clock_timestamp()
      WHERE NOT (${active})
      RETURNING "startedAt"
    `;
    if (!claim) return null;

    // A prior worker may have saved a listing while we waited for its claim.
    const existing = await findSavedChurch(site, tx);
    if (existing && !forceReEvaluate) {
      await finishSubmission(tx, site.domain, operationId);
      return { existing, progress: null };
    }
    const progress = await tx.churchSubmissionProgress.create({
      data: { operationId, domain: site.domain, startedAt: claim.startedAt },
      select: { receipt: true, startedAt: true },
    });
    return { existing, progress };
  });
}

export async function reportStage(operationId: string, stage: ChurchSubmissionStage) {
  const owned = await prisma.$executeRaw`
    UPDATE "ChurchSubmissionProgress" SET "stage" = ${stage}::"ChurchSubmissionStage"
    FROM "ChurchSubmission"
    WHERE "ChurchSubmissionProgress"."operationId" = ${operationId}::uuid
      AND "ChurchSubmission"."operationId" = "ChurchSubmissionProgress"."operationId"
      AND "ChurchSubmission"."domain" = "ChurchSubmissionProgress"."domain" AND ${active}
  `;
  if (!owned) throw new Error("The evaluation expired.");
}

// Delete under the same transaction that saves the listing. A competing claim
// waits for commit, and an expired worker can never save over its successor.
export async function finishSubmission(tx: Prisma.TransactionClient, domain: string, operationId: string) {
  const owned = await tx.$executeRaw`
    DELETE FROM "ChurchSubmission"
    WHERE "domain" = ${domain} AND "operationId" = ${operationId}::uuid AND ${active}
  `;
  if (!owned) throw new Error("The evaluation expired. Check the directory before trying again.");
}

function pathOf(url: string) {
  return new URL(url).pathname.replace(/\/$/, "");
}

async function findSavedChurch(site: ChurchWebsite, db: Pick<Prisma.TransactionClient, "$queryRaw"> = prisma) {
  // Match the expression index church_domain_idx, including pre-existing full URLs.
  // Prefer an exact listing, then its path, then the earliest entry on that domain.
  const rows = await db.$queryRaw<{ id: string; website: string }[]>`
    SELECT "id", "website" FROM "church"
    WHERE regexp_replace(rtrim(substring(lower("website") FROM '^(?:https?://)?(?:[^/?#]*@)?(\\[[^]]+\\]|[^:/?#]+)'), '.'), '^www[.]', '') = ${site.domain}
    ORDER BY "createdAt", "id"
  `;
  const path = pathOf(site.url);
  return rows.find(row => row.website === site.url)
    ?? rows.find(row => {
      const saved = normalizeChurchWebsite(row.website);
      return saved && pathOf(saved.url) === path;
    })
    ?? rows[0];
}

export async function checkSubmission(site: ChurchWebsite, join = false): Promise<ChurchCheck> {
  // Check in this order. A commit between reads replaces the claim with the
  // listing, so a completed evaluation cannot appear missing.
  const [pending] = await prisma.$queryRaw<{ operationId: string; receipt: string | null }[]>`
    SELECT "operationId", CASE WHEN ${join} THEN "receipt" END AS "receipt"
    FROM "ChurchSubmission"
    LEFT JOIN "ChurchSubmissionProgress" USING ("operationId", "domain")
    WHERE "domain" = ${site.domain} AND ${active}
  `;
  const saved = await findSavedChurch(site);
  if (saved) return { exists: true, churchId: saved.id };
  if (!pending) return { exists: false };
  return {
    exists: false, pending: true, operationId: pending.operationId,
    ...(pending.receipt && { receipt: pending.receipt }),
  };
}

// One snapshot. Saving replaces the claim with the public evaluation atomically.
// A failed, expired or superseded attempt has neither, even after another retry.
export async function submissionStatus(domain: string, operationId: string, receipt: string) {
  const [row] = await prisma.$queryRaw<{
    startedAt: Date; stage: ChurchSubmissionStage | null; pending: boolean | null; churchId: string | null;
  }[]>`
    SELECT progress."startedAt", progress."stage", (${active}) AS "pending", evaluation."churchId"
    FROM "ChurchSubmissionProgress" progress
    LEFT JOIN "ChurchSubmission" USING ("operationId", "domain")
    LEFT JOIN "churchEvaluation" evaluation ON evaluation."id" = progress."operationId"::text
    WHERE progress."operationId" = ${operationId}::uuid AND progress."receipt" = ${receipt}::uuid
      AND progress."domain" = ${domain}
  `;
  if (!row) return null;
  const base = { operationId, startedAt: row.startedAt };
  if (row.churchId) return { ...base, status: "saved", churchId: row.churchId };
  if (row.pending) return { ...base, status: "pending", stage: row.stage };
  return { ...base, status: "failed" };
}
