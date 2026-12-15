import { randomUUID } from "node:crypto";
import type { journalEntry, Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { getPersistedJournalGenerationStatus, type JournalGenerationStatus, type PersistedJournalAIOutput } from "@/types/journal";

export type ReflectionRun = { id: string; reflectionOwner: string };
export const leaseExpiry = { select: { expiresAt: true } } as const;

export function reflectionStatus(entry: {
  entryType: string;
  aiOutput: PersistedJournalAIOutput;
  reflectionLease: { expiresAt: Date } | null;
}): JournalGenerationStatus {
  if (entry.reflectionLease && entry.reflectionLease.expiresAt.getTime() > Date.now()) return "pending";
  if (entry.entryType === "PERSONAL") return getPersistedJournalGenerationStatus(entry.aiOutput);
  return !entry.aiOutput?.call1 ? "failed" : entry.aiOutput.call2 ? "complete" : "partial";
}

// The parent row is locked (or newly inserted) by the caller. This lease
// outlasts each route's 300-second runtime limit without holding a connection.
export async function claimReflection(tx: Prisma.TransactionClient, entryId: string) {
  const owner = randomUUID();
  const claimed = await tx.$executeRaw`
    INSERT INTO "JournalReflectionLease" ("entryId", owner, "expiresAt")
    VALUES (${entryId}, ${owner}::uuid, clock_timestamp() + interval '310 seconds')
    ON CONFLICT ("entryId") DO UPDATE
    SET owner = EXCLUDED.owner, "expiresAt" = EXCLUDED."expiresAt"
    WHERE "JournalReflectionLease"."expiresAt" <= clock_timestamp()
  `;
  return claimed ? owner : null;
}

// Re-read checkpoints under the same lock used by the stage writers.
// The request can have been overtaken during authorization or context lookup.
export async function claimReflectionRetry(
  entry: Pick<journalEntry, "id" | "entryType" | "authorProfileId" | "subjectMemberId" | "heritageOperationId">,
) {
  return prisma.$transaction(async tx => {
    const [locked] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "journalEntry" WHERE id = ${entry.id} FOR UPDATE`;
    const current = locked && await tx.journalEntry.findUnique({
      where: { id: entry.id, entryType: entry.entryType, authorProfileId: entry.authorProfileId,
        subjectMemberId: entry.subjectMemberId, heritageOperationId: entry.heritageOperationId },
      include: { aiOutput: true },
    });
    if (!current) return Response.json({ error: "This entry changed. Reload before retrying." }, { status: 409 });
    const personal = current.entryType === "PERSONAL";
    if (personal ? getPersistedJournalGenerationStatus(current.aiOutput) === "complete"
      : current.aiOutput?.call1 && current.aiOutput.call2) {
      return Response.json({ error: personal
        ? "This journal entry already has a complete AI reflection."
        : "This log already has a complete shepherding reflection." }, { status: 409 });
    }
    const reflectionOwner = await claimReflection(tx, entry.id);
    if (!reflectionOwner) {
      return Response.json({ error: "Reflection already in progress.", generationStatus: "pending" }, { status: 409 });
    }
    return { ...current, reflectionOwner };
  });
}

// Stage writes already hold the parent lock. An expired or replaced owner
// cannot write a late result into the next run's checkpoints.
export async function requireReflectionOwner(tx: Prisma.TransactionClient, run: ReflectionRun) {
  const [lease] = await tx.$queryRaw<{ entryId: string }[]>`
    SELECT "entryId" FROM "JournalReflectionLease"
    WHERE "entryId" = ${run.id} AND owner = ${run.reflectionOwner}::uuid AND "expiresAt" > clock_timestamp()
  `;
  if (!lease) throw new Error("The reflection lease expired or was replaced.");
}

// A reader disconnect must not abort the other parallel stages or release
// their lease before the checkpoint has been written.
export function reflectionStream(
  run: ReflectionRun,
  process: (send: (event: object) => void) => Promise<void>,
) {
  let connected = true;
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    cancel() { connected = false; },
    async start(controller) {
      const send = (event: object) => {
        if (connected) controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
      };
      try {
        await process(send);
      } catch (error) {
        console.error("Journal reflection failed:", error);
        send({ type: "error", message: "AI processing failed. Please try again." });
      } finally {
        await prisma.journalReflectionLease.deleteMany({
          where: { entryId: run.id, owner: run.reflectionOwner },
        }).catch(error => console.error("Failed to release journal reflection lease:", error));
        if (connected) controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" },
  });
}
