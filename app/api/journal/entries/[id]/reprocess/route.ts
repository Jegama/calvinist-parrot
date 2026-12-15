// app/api/journal/entries/[id]/reprocess/route.ts
// POST: Reprocess AI analysis for an existing journal entry

import { NextResponse } from "next/server";
import { checkJournalScope } from "@/lib/journal-write";
import prisma from "@/lib/prisma";
import { getRecentEntryContext } from "@/utils/journal/llm";
import { processJournalEntry } from "@/utils/journal/process-entry";
import { claimReflectionRetry, reflectionStream } from "@/lib/journal-reflection";
import { requireAuthenticatedUser } from "@/lib/auth";

export const maxDuration = 300;

/**
 * POST /api/journal/entries/[id]/reprocess
 * Reprocesses the AI analysis for an existing entry (useful when processing failed)
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: entryId } = await params;

    const { userId: authenticatedUserId, errorResponse } = await requireAuthenticatedUser();
    if (errorResponse || !authenticatedUserId)
      return errorResponse ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const mismatch = await checkJournalScope(request, authenticatedUserId);
    if (mismatch) return mismatch;

    // Get user profile
    const profile = await prisma.userProfile.findUnique({
      where: { appwriteUserId: authenticatedUserId },
    });

    if (!profile) {
      return NextResponse.json({ error: "User profile not found" }, { status: 404 });
    }

    // Verify the entry exists and belongs to the user
    const entry = await prisma.journalEntry.findUnique({
      where: { id: entryId },
      select: { id: true, entryType: true, authorProfileId: true, subjectMemberId: true, heritageOperationId: true },
    });

    if (
      !entry ||
      entry.entryType !== "PERSONAL" ||
      entry.authorProfileId !== profile.id
    ) {
      return NextResponse.json({ error: "Entry not found" }, { status: 404 });
    }

    const run = await claimReflectionRetry(entry);
    if (run instanceof Response) return run;
    return reflectionStream(run, async send => {
      const recentContext = await getRecentEntryContext(profile.id, 5);
      await processJournalEntry(run, recentContext, send);
    });
  } catch (error) {
    console.error("Error reprocessing journal entry:", error);
    return NextResponse.json(
      { error: "Failed to reprocess journal entry" },
      { status: 500 }
    );
  }
}
