// app/api/kids-discipleship/logs/[id]/route.ts
// GET: Get log detail
// PATCH: Update log inputs or review the tags of a completed reflection

import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { flattenKidsTags, HERITAGE_TAG_OPTIONS, MAX_TAGS_PER_GROUP } from "@/lib/heritage-tags";
import prisma from "@/lib/prisma";
import { leaseExpiry, reflectionStatus } from "@/lib/journal-reflection";
import { checkJournalScope } from "@/lib/journal-write";
import { lockKidsLog } from "@/utils/kids-discipleship/lock-log";
import { requireAuthenticatedUser } from "@/lib/auth";
import { assertHouseholdAccess } from "@/lib/householdService";

/**
 * GET /api/kids-discipleship/logs/[id]
 * Query params: none
 */
export async function GET(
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
    include: {
      aiOutput: true,
      reflectionLease: leaseExpiry,
    },
  });

  if (!log || log.entryType !== "DISCIPLESHIP") {
    return NextResponse.json({ error: "Log not found" }, { status: 404 });
  }

  // Get the child to verify household access
  if (!log.subjectMemberId) {
    return NextResponse.json({ error: "Invalid log entry" }, { status: 400 });
  }

  const child = await prisma.prayerMember.findUnique({
    where: { id: log.subjectMemberId },
    select: { spaceId: true, displayName: true, birthdate: true },
  });

  if (!child) {
    return NextResponse.json({ error: "Child not found" }, { status: 404 });
  }

  try {
    await assertHouseholdAccess(userId, child.spaceId);
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
  }

  return NextResponse.json({
    log: {
      id: log.id,
      revision: log.heritageOperationId ?? log.id,
      entryDate: log.entryDate.toISOString(),
      entryText: log.entryText,
      category: log.category,
      gospelConnection: log.gospelConnection,
      tags: log.tags,
      createdAt: log.createdAt.toISOString(),
      updatedAt: log.updatedAt.toISOString(),
      child: {
        id: log.subjectMemberId,
        displayName: child.displayName,
        birthdate: child.birthdate?.toISOString() ?? null,
      },
      generationStatus: reflectionStatus(log),
      aiOutput: log.aiOutput
        ? {
            call1: log.aiOutput.call1,
            call2: log.aiOutput.call2,
            modelInfo: log.aiOutput.modelInfo,
            createdAt: log.aiOutput.createdAt.toISOString(),
          }
        : null,
    },
  });
}

const tagList = (options: readonly string[]) => z.array(z.enum(options))
  .max(MAX_TAGS_PER_GROUP)
  .refine(values => new Set(values).size === values.length);

const tagReview = z.strictObject({
  tagReviewVersion: z.number().int().nonnegative(),
  tags: z.strictObject({
    circumstance: tagList(HERITAGE_TAG_OPTIONS.circumstance),
    heartIssue: tagList(HERITAGE_TAG_OPTIONS.heartIssue),
    virtue: tagList(HERITAGE_TAG_OPTIONS.virtue),
    developmentalArea: tagList(HERITAGE_TAG_OPTIONS.developmentalArea),
  }),
});

async function reviewTags(id: string, revision: string | null, body: unknown) {
  const parsed = tagReview.safeParse(body);
  if (!parsed.success || !revision) {
    return NextResponse.json({ error: "Invalid tag review." }, { status: 400 });
  }
  const { tags, tagReviewVersion } = parsed.data;
  // Serialize with edits and generation. Two parents can review the same input revision.
  const result = await prisma.$transaction(async tx => {
    const current = await lockKidsLog(tx, id);
    if (!current || revision !== (current.heritageOperationId ?? id)) return null;
    if (current.category === "NURTURE" && tags.heartIssue.length) {
      return NextResponse.json({ error: "Nurture logs cannot have heart issue tags." }, { status: 400 });
    }
    const saved = await tx.journalEntryAI.findUnique({
      where: { entryId: id }, select: { call1: true, call2: true },
    });
    const output = saved?.call2;
    if (!saved?.call1 || !output || typeof output !== "object" || Array.isArray(output)
      || !output.tags || (output.tagReviewVersion ?? 0) !== tagReviewVersion) return null;

    const review = { tags, tagReviewVersion: tagReviewVersion + 1 };
    await tx.journalEntryAI.update({
      where: { entryId: id }, data: { call2: { ...output, ...review } },
    });
    await tx.journalEntry.update({ where: { id }, data: { tags: flattenKidsTags(review) } });
    return NextResponse.json(review);
  });
  return result ?? NextResponse.json(
    { error: "This log or its tags changed. Review the latest version before saving." },
    { status: 409 },
  );
}

/**
 * PATCH /api/kids-discipleship/logs/[id]
 * Body: { entryText?, category? } or { tags, tagReviewVersion } with x-parrot-log-revision
 * Note: Changing entryText or category does NOT automatically re-run AI
 * Use POST to /reprocess if needed
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const { userId, errorResponse } = await requireAuthenticatedUser();
  if (errorResponse) return errorResponse;
  const mismatch = await checkJournalScope(request, userId);
  if (mismatch) return mismatch;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid log update." }, { status: 400 });
  }
  const { entryText, category } = body;

  const log = await prisma.journalEntry.findUnique({
    where: { id },
    select: {
      id: true,
      entryType: true,
      subjectMemberId: true,
    },
  });

  if (!log || log.entryType !== "DISCIPLESHIP") {
    return NextResponse.json({ error: "Log not found" }, { status: 404 });
  }

  if (!log.subjectMemberId) {
    return NextResponse.json({ error: "Invalid log entry" }, { status: 400 });
  }

  const child = await prisma.prayerMember.findUnique({
    where: { id: log.subjectMemberId },
    select: { spaceId: true, isChild: true },
  });

  if (!child?.isChild) {
    return NextResponse.json({ error: "Child not found" }, { status: 404 });
  }

  try {
    await assertHouseholdAccess(userId, child.spaceId);
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
  }

  if ("tags" in body || "tagReviewVersion" in body) {
    return reviewTags(id, request.headers.get("x-parrot-log-revision"), body);
  }

  // Build update data
  const updateData: Record<string, unknown> = {};

  if (entryText !== undefined) {
    updateData.entryText = entryText;
  }

  if (category !== undefined) {
    if (!["NURTURE", "ADMONITION"].includes(category)) {
      return NextResponse.json(
        { error: "Invalid category. Must be NURTURE or ADMONITION" },
        { status: 400 }
      );
    }
    updateData.category = category;
  }

  if (Object.keys(updateData).length === 0) {
    return NextResponse.json({ error: "No fields to update" }, { status: 400 });
  }

  const updatedLog = await prisma.$transaction(async (tx) => {
    const current = await lockKidsLog(tx, id);
    if (!current) return null;
    const changed = (entryText !== undefined && entryText !== current.entryText)
      || (category !== undefined && category !== current.category);
    if (changed) {
      await tx.journalReflectionLease.deleteMany({ where: { entryId: id } });
      await tx.journalEntryAI.deleteMany({ where: { entryId: id } });
    }
    return tx.journalEntry.update({
      where: { id },
      data: changed ? { ...updateData, tags: [], heritageOperationId: randomUUID() } : updateData,
      include: { aiOutput: true },
    });
  });
  if (!updatedLog) return NextResponse.json({ error: "Log not found" }, { status: 404 });

  return NextResponse.json({
    log: {
      id: updatedLog.id,
      revision: updatedLog.heritageOperationId ?? updatedLog.id,
      entryDate: updatedLog.entryDate.toISOString(),
      entryText: updatedLog.entryText,
      category: updatedLog.category,
      tags: updatedLog.tags,
      createdAt: updatedLog.createdAt.toISOString(),
      updatedAt: updatedLog.updatedAt.toISOString(),
      aiOutput: updatedLog.aiOutput
        ? {
            call1: updatedLog.aiOutput.call1,
            call2: updatedLog.aiOutput.call2,
          }
        : null,
    },
  });
}

/**
 * DELETE /api/kids-discipleship/logs/[id]
 * Query params: none
 */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  void request;
  const { userId, errorResponse } = await requireAuthenticatedUser();
  if (errorResponse) return errorResponse;

  const log = await prisma.journalEntry.findUnique({
    where: { id },
    select: {
      id: true,
      entryType: true,
      subjectMemberId: true,
    },
  });

  if (!log || log.entryType !== "DISCIPLESHIP") {
    return NextResponse.json({ error: "Log not found" }, { status: 404 });
  }

  if (!log.subjectMemberId) {
    return NextResponse.json({ error: "Invalid log entry" }, { status: 400 });
  }

  const child = await prisma.prayerMember.findUnique({
    where: { id: log.subjectMemberId },
    select: { spaceId: true },
  });

  if (!child) {
    return NextResponse.json({ error: "Child not found" }, { status: 404 });
  }

  try {
    await assertHouseholdAccess(userId, child.spaceId);
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
  }

  // Delete the log (AI output will cascade delete)
  await prisma.journalEntry.delete({
    where: { id },
  });

  return NextResponse.json({ success: true });
}
