import { Prisma } from "@prisma/client";
import { z } from "zod";
import { recordEngagement } from "@/lib/analytics/engagement-store";
import prisma from "@/lib/prisma";
import { samePlanFields } from "@/lib/plan-fields";
import { accountDraftScope } from "@/lib/question-draft";
import { claimReflection, leaseExpiry, reflectionStatus } from "@/lib/journal-reflection";

// The auth cookie, never this optional precondition, establishes identity.
export async function checkJournalScope(request: Request, userId: string) {
  const supplied = request.headers.get("x-parrot-draft-scope");
  if (supplied !== null && supplied !== await accountDraftScope(userId)) {
    return Response.json({ error: "Journal session changed." }, { status: 412 });
  }
}

// A lost receipt can leave the writer retrying either a duplicate ID
// or an old version. Confirm the exact saved snapshot without rewriting it.
export async function savePlanVersion<T extends object>(options: {
  period: number | string;
  fields: object;
  patch?: boolean;
  write: Promise<T> | null;
  read?: () => Promise<T | null>;
}) {
  if (options.write) {
    try {
      return await options.write;
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || !["P2002", "P2025"].includes(error.code)) throw error;
    }
  }
  const saved = await options.read?.();
  if (saved && samePlanFields(options.period, options.fields, saved, !!options.patch)) return saved;
  return Response.json({ error: "The saved version changed. Copy your edits before reopening it." }, { status: 409 });
}

// A lost entry_created event leaves the draft in the editor. The existing
// primary key makes an exact replay safe even across concurrent requests.
export async function createJournalEntry(
  draftId: unknown,
  data: Prisma.journalEntryUncheckedCreateInput
) {
  const parsed = z.uuid().optional().safeParse(draftId);
  if (!parsed.success) return Response.json({ error: "Invalid draft identifier." }, { status: 400 });
  const id = parsed.data;
  const personal = data.entryType === "PERSONAL";
  try {
    return await prisma.$transaction(async tx => {
      const entry = await tx.journalEntry.create({ data: { ...data, id } });
      const reflectionOwner = await claimReflection(tx, entry.id);
      if (!reflectionOwner) throw new Error("Could not claim the new journal reflection.");
      if (personal) {
        await tx.userProfile.update({
          where: { id: data.authorProfileId },
          data: { journalEntriesCount: { increment: 1 } },
        });
      }
      await recordEngagement(personal ? "personal_journal" : "heritage_journal", "saved", entry.id, "web", tx);
      return { ...entry, reflectionOwner };
    });
  } catch (error) {
    if (!id || !(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") throw error;
    const saved = await prisma.journalEntry.findUnique({
      where: { id, authorProfileId: data.authorProfileId, entryType: data.entryType },
      include: { aiOutput: true, reflectionLease: leaseExpiry },
    });
    if (!saved || saved.entryText !== data.entryText || saved.subjectMemberId !== (data.subjectMemberId ?? null) ||
      saved.category !== (data.category ?? null) || saved.gospelConnection !== (data.gospelConnection ?? null) ||
      (!personal && saved.spaceId !== data.spaceId)) {
      return Response.json({
        error: "An earlier version was already saved. Copy your changes to a new draft.",
      }, { status: 409 });
    }
    const entry = {
      id: saved.id, entryDate: saved.entryDate, entryText: saved.entryText, tags: saved.tags,
      revision: personal ? undefined : saved.heritageOperationId ?? saved.id,
      category: saved.category, gospelConnection: saved.gospelConnection,
      createdAt: saved.createdAt, updatedAt: saved.updatedAt,
      aiOutput: saved.aiOutput ? { call1: saved.aiOutput.call1, call2: saved.aiOutput.call2 } : null,
      generationStatus: reflectionStatus(saved),
    };
    return new Response(JSON.stringify({ type: "entry_created", replayed: true, entry }) + "\n", {
      headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" },
    });
  }
}
