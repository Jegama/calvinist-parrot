// POST: Reprocess AI analysis for an existing Heritage Journal entry

import { NextResponse } from "next/server";
import type { LogCategory } from "@prisma/client";
import { claimReflectionRetry, reflectionStream } from "@/lib/journal-reflection";
import { checkJournalScope } from "@/lib/journal-write";
import prisma from "@/lib/prisma";
import { requireAuthenticatedUser } from "@/lib/auth";
import { assertHouseholdAccess } from "@/lib/householdService";
import {
  buildPromptContext,
  generateKidsReflection,
  getCurrentAnnualPlan,
} from "@/utils/kids-discipleship/llm";

export const maxDuration = 300;

/**
 * POST /api/kids-discipleship/logs/[id]/reprocess
 * Generates missing AI stages for an existing Heritage Journal entry.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  const { userId, errorResponse } = await requireAuthenticatedUser();
  if (errorResponse) return errorResponse;

  const mismatch = await checkJournalScope(request, userId);
  if (mismatch) return mismatch;

  const log = await prisma.journalEntry.findUnique({
    where: { id },
    select: {
      id: true,
      entryType: true,
      heritageOperationId: true,
      authorProfileId: true,
      category: true,
      subjectMemberId: true,
    },
  });

  if (!log || log.entryType !== "DISCIPLESHIP") {
    return NextResponse.json({ error: "Log not found" }, { status: 404 });
  }

  if (!log.subjectMemberId || !log.category) {
    return NextResponse.json({ error: "Invalid log entry" }, { status: 400 });
  }

  const child = await prisma.prayerMember.findUnique({
    where: { id: log.subjectMemberId },
    select: {
      id: true,
      spaceId: true,
      isChild: true,
      displayName: true,
      birthdate: true,
    },
  });

  if (!child || !child.isChild) {
    return NextResponse.json({ error: "Child member not found" }, { status: 404 });
  }

  if (!child.birthdate) {
    return NextResponse.json(
      {
        error:
          "Child birthdate is required for Heritage Journal. Please add a birthdate in Family Space settings.",
      },
      { status: 400 }
    );
  }

  try {
    await assertHouseholdAccess(userId, child.spaceId);
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
  }

  // A partner may have changed the log since the writer saw this card.
  const revision = request.headers.get("x-parrot-log-revision");
  if (revision !== null && revision !== (log.heritageOperationId ?? log.id)) {
    return NextResponse.json({ error: "This log changed. Check the latest version before retrying." }, { status: 409 });
  }
  const run = await claimReflectionRetry(log);
  if (run instanceof Response) return run;
  return reflectionStream(run, async send => {
    const annualPlan = await getCurrentAnnualPlan(child.id);
    const promptContext = buildPromptContext({
      childId: child.id,
      childName: child.displayName,
      childBirthdate: child.birthdate!,
      category: run.category as LogCategory,
      entryText: run.entryText,
      gospelConnection: run.gospelConnection,
      characterGoal: annualPlan?.characterGoal || null,
      competencyGoal: annualPlan?.competencyGoal || null,
    });

    const { call1, call2, tags } = await generateKidsReflection(run, promptContext, send, run.aiOutput);
    send({
      type: "done",
      entry: {
        id: run.id,
        revision: run.heritageOperationId ?? run.id,
        entryDate: run.entryDate.toISOString(),
        entryText: run.entryText,
        category: run.category,
        gospelConnection: run.gospelConnection,
        tags,
      },
      call1,
      call2,
    });
  });
}
