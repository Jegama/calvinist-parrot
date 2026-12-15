// POST: Reprocess AI analysis for an existing Heritage Journal entry

import { NextResponse } from "next/server";
import type { LogCategory } from "@prisma/client";
import { checkJournalScope } from "@/lib/journal-write";
import prisma from "@/lib/prisma";
import { requireAuthenticatedUser } from "@/lib/auth";
import { assertHouseholdAccess } from "@/lib/householdService";
import {
  buildPromptContext,
  generateKidsReflection,
  getCurrentAnnualPlan,
} from "@/utils/kids-discipleship/llm";

function streamEvent(
  controller: ReadableStreamDefaultController<Uint8Array>,
  event: object
) {
  controller.enqueue(
    new TextEncoder().encode(`${JSON.stringify(event)}\n`)
  );
}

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
      entryDate: true,
      entryText: true,
      category: true,
      subjectMemberId: true,
      gospelConnection: true,
      aiOutput: {
        select: {
          id: true,
          call1: true,
          call2: true,
          modelInfo: true,
        },
      },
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

  if (log.aiOutput?.call1 && log.aiOutput.call2) {
    return NextResponse.json(
      { error: "This log already has a complete shepherding reflection." },
      { status: 409 }
    );
  }

  const annualPlan = await getCurrentAnnualPlan(child.id);
  const promptContext = buildPromptContext({
    childId: child.id,
    childName: child.displayName,
    childBirthdate: child.birthdate,
    category: log.category as LogCategory,
    entryText: log.entryText,
    gospelConnection: log.gospelConnection,
    characterGoal: annualPlan?.characterGoal || null,
    competencyGoal: annualPlan?.competencyGoal || null,
  });

  const stream = new ReadableStream({
    async start(controller) {
      try {
        const { call1, call2, tags } = await generateKidsReflection(
          log,
          promptContext,
          (event) => streamEvent(controller, event),
          log.aiOutput
        );

        streamEvent(controller, {
          type: "done",
          entry: {
            id: log.id,
            entryDate: log.entryDate.toISOString(),
            entryText: log.entryText,
            category: log.category,
            gospelConnection: log.gospelConnection,
            tags,
          },
          call1,
          call2,
        });
      } catch (error) {
        console.error("Error reprocessing kids log:", error);
        streamEvent(controller, {
          type: "error",
          message: "AI processing failed. Please try again.",
        });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
