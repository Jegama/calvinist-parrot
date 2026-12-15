// app/api/kids-discipleship/logs/route.ts
// GET: List logs for a child with filters (date range, category)
// POST: Create log + stream AI results progressively

import { NextResponse } from "next/server";
import { leaseExpiry, reflectionStatus, reflectionStream } from "@/lib/journal-reflection";
import { checkJournalScope, createJournalEntry } from "@/lib/journal-write";
import prisma from "@/lib/prisma";
import { requireAuthenticatedUser } from "@/lib/auth";
import { assertHouseholdAccess } from "@/lib/householdService";
import {
  buildPromptContext,
  generateKidsReflection,
  getCurrentAnnualPlan,
} from "@/utils/kids-discipleship/llm";
import type { LogCategory } from "@prisma/client";

export const maxDuration = 300;

/**
 * GET /api/kids-discipleship/logs
 * Query params: memberId, category?, startDate?, endDate?, page?, limit?
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const memberId = searchParams.get("memberId");
  const category = searchParams.get("category") as LogCategory | null;
  const startDate = searchParams.get("startDate");
  const endDate = searchParams.get("endDate");
  const page = parseInt(searchParams.get("page") || "1", 10);
  const requestedLimit = parseInt(searchParams.get("limit") || "20", 10);

  if (!memberId) {
    return NextResponse.json(
      { error: "Missing memberId" },
      { status: 400 }
    );
  }

  const { userId, errorResponse } = await requireAuthenticatedUser();
  if (errorResponse) return errorResponse;
  const mismatch = await checkJournalScope(request, userId);
  if (mismatch) return mismatch;

  // Verify the child belongs to user's household
  const child = await prisma.prayerMember.findUnique({
    where: { id: memberId },
    select: { spaceId: true, isChild: true, displayName: true },
  });

  if (!child || !child.isChild) {
    return NextResponse.json(
      { error: "Child member not found" },
      { status: 404 }
    );
  }

  try {
    await assertHouseholdAccess(userId, child.spaceId);
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
  }

  const limit = Math.min(Math.max(requestedLimit, 1), 50);

  // Build where clause
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const where: any = {
    subjectMemberId: memberId,
    entryType: "DISCIPLESHIP",
  };

  if (category) {
    where.category = category;
  }

  if (startDate || endDate) {
    where.entryDate = {};
    if (startDate) where.entryDate.gte = new Date(startDate);
    if (endDate) where.entryDate.lte = new Date(endDate);
  }

  const [logs, total] = await Promise.all([
    prisma.journalEntry.findMany({
      where,
      include: {
        reflectionLease: leaseExpiry,
        aiOutput: {
          select: {
            modelInfo: true,
            call1: true,
            call2: true,
          },
        },
      },
      orderBy: { entryDate: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.journalEntry.count({ where }),
  ]);

  return NextResponse.json({
    logs: logs.map((log) => ({
      id: log.id,
      revision: log.heritageOperationId ?? log.id,
      entryDate: log.entryDate.toISOString(),
      entryText: log.entryText,
      category: log.category,
      gospelConnection: log.gospelConnection,
      tags: log.tags,
      createdAt: log.createdAt.toISOString(),
      generationStatus: reflectionStatus(log),
      aiOutput: log.aiOutput
        ? {
            call1: log.aiOutput.call1,
            call2: log.aiOutput.call2,
          }
        : null,
    })),
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  });
}

/**
 * POST /api/kids-discipleship/logs
 * Body: { userId, memberId, category, entryText, gospelConnection? }
 * Creates a log entry and streams AI reflection
 */
export async function POST(request: Request) {
  const body = await request.json();
  const { memberId, category, entryText, gospelConnection } = body;

  if (!memberId || !category || !entryText) {
    return NextResponse.json(
      { error: "Missing required fields: memberId, category, entryText" },
      { status: 400 }
    );
  }

  if (!["NURTURE", "ADMONITION"].includes(category)) {
    return NextResponse.json(
      { error: "Invalid category. Must be NURTURE or ADMONITION" },
      { status: 400 }
    );
  }

  const wordCount = entryText.trim().split(/\s+/).filter(Boolean).length;
  if (wordCount < 15) {
    return NextResponse.json(
      { error: "Entry text is too short. Please write at least a few words describing what happened." },
      { status: 400 }
    );
  }
  if (wordCount > 2000) {
    return NextResponse.json(
      { error: "Entry text is too long. Please keep it under 2,000 words." },
      { status: 400 }
    );
  }

  const { userId, errorResponse } = await requireAuthenticatedUser();
  if (errorResponse) return errorResponse;

  const mismatch = await checkJournalScope(request, userId);
  if (mismatch) return mismatch;

  // Get user profile
  const profile = await prisma.userProfile.findUnique({
    where: { appwriteUserId: userId },
    select: { id: true },
  });

  if (!profile) {
    return NextResponse.json({ error: "User profile not found" }, { status: 404 });
  }

  // Verify the child belongs to user's household
  const child = await prisma.prayerMember.findUnique({
    where: { id: memberId },
    select: { id: true, spaceId: true, isChild: true, displayName: true, birthdate: true },
  });

  if (!child || !child.isChild) {
    return NextResponse.json(
      { error: "Child member not found" },
      { status: 404 }
    );
  }

  if (!child.birthdate) {
    return NextResponse.json(
      { error: "Child birthdate is required for Heritage Journal. Please add a birthdate in Family Space settings." },
      { status: 400 }
    );
  }

  try {
    await assertHouseholdAccess(userId, child.spaceId);
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
  }

  const entry = await createJournalEntry(body.draftId, {
    spaceId: child.spaceId, authorProfileId: profile.id, entryText, entryType: "DISCIPLESHIP",
    category: category as LogCategory, subjectMemberId: memberId, gospelConnection: gospelConnection || null, tags: [],
  });
  if (entry instanceof Response) return entry;

  return reflectionStream(entry, async send => {
    const saved = {
      id: entry.id,
      revision: entry.heritageOperationId ?? entry.id,
      entryDate: entry.entryDate.toISOString(),
      entryText: entry.entryText,
      category: entry.category,
      gospelConnection: entry.gospelConnection,
    };
    send({ type: "entry_created", entry: { ...saved, generationStatus: "pending" } });

    const annualPlan = await getCurrentAnnualPlan(memberId);
    const promptContext = buildPromptContext({
      childId: child.id,
      childName: child.displayName,
      childBirthdate: child.birthdate!,
      category: category as LogCategory,
      entryText,
      gospelConnection: gospelConnection || null,
      characterGoal: annualPlan?.characterGoal || null,
      competencyGoal: annualPlan?.competencyGoal || null,
    });

    const { call1, call2, tags } = await generateKidsReflection(entry, promptContext, send);
    send({ type: "done", entry: { ...saved, tags }, call1, call2 });
  });
}
