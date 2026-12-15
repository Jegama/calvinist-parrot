import { randomUUID } from "node:crypto";
import type { journalEntry, Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { getPersistedJournalGenerationStatus, type JournalGenerationStatus, type PersistedJournalAIOutput } from "@/types/journal";

export type ReflectionRun = { id: string; reflectionOwner: string };
export const leaseExpiry = { select: { expiresAt: true } } as const;

type SavedReflection = {
  entryType: string;
  aiOutput: PersistedJournalAIOutput;
  reflectionLease?: { expiresAt: Date } | null;
};

export function reflectionStatus(entry: SavedReflection): JournalGenerationStatus {
  const status = entry.entryType === "PERSONAL"
    ? getPersistedJournalGenerationStatus(entry.aiOutput)
    : !entry.aiOutput?.call1 ? "failed" : entry.aiOutput.call2 ? "complete" : "partial";
  // The last checkpoint commits before the stream releases its lease.
  if (status === "complete") return status;
  return entry.reflectionLease && entry.reflectionLease.expiresAt.getTime() > Date.now() ? "pending" : status;
}

// Only return the same public fields as a saved entry, never a lease or owner.
export function journalReceipt(saved: journalEntry & SavedReflection) {
  return {
    id: saved.id, entryDate: saved.entryDate, entryText: saved.entryText, tags: saved.tags,
    revision: saved.entryType === "PERSONAL" ? undefined : saved.heritageOperationId ?? saved.id,
    category: saved.category, gospelConnection: saved.gospelConnection,
    createdAt: saved.createdAt, updatedAt: saved.updatedAt,
    aiOutput: saved.aiOutput ? { call1: saved.aiOutput.call1, call2: saved.aiOutput.call2 } : null,
    generationStatus: reflectionStatus(saved),
  };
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
    if (reflectionStatus(current) === "complete") {
      if (current.entryType === "PERSONAL") {
        return Response.json({
          error: "This journal entry already has a complete AI reflection.",
          generationStatus: "complete", entry: journalReceipt(current),
        }, { status: 409 });
      }
      return Response.json({ error: "This log already has a complete shepherding reflection." }, { status: 409 });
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
