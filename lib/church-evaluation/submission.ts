import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { normalizeChurchWebsite, type ChurchCheck, type ChurchWebsite } from "./website";

// Both POST routes end after 300 seconds. A crashed run should not block retries forever.
const active = Prisma.sql`"ChurchSubmission"."startedAt" > clock_timestamp() - interval '310 seconds'`;

export async function claimSubmission(domain: string, operationId: string) {
  return prisma.$executeRaw`
    INSERT INTO "ChurchSubmission" ("domain", "operationId")
    VALUES (${domain}, ${operationId}::uuid)
    ON CONFLICT ("domain") DO UPDATE
    SET "operationId" = EXCLUDED."operationId", "startedAt" = clock_timestamp()
    WHERE NOT (${active})
  `;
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

export async function findSavedChurch(site: ChurchWebsite) {
  // Match the expression index church_domain_idx, including pre-existing full URLs.
  // Prefer an exact listing, then its path, then the earliest entry on that domain.
  const rows = await prisma.$queryRaw<{ id: string; website: string }[]>`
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

export async function checkSubmission(site: ChurchWebsite): Promise<ChurchCheck> {
  // Check in this order. A commit between reads replaces the claim with the
  // listing, so a completed evaluation cannot appear missing.
  const [pending] = await prisma.$queryRaw<{ operationId: string }[]>`
    SELECT "operationId" FROM "ChurchSubmission" WHERE "domain" = ${site.domain} AND ${active}
  `;
  const saved = await findSavedChurch(site);
  if (saved) return { exists: true, churchId: saved.id };
  return pending ? { exists: false, pending: true, operationId: pending.operationId } : { exists: false };
}
