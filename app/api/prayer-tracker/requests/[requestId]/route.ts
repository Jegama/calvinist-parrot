import { NextResponse } from "next/server";
import { suggestionKey } from "@/app/prayer-tracker/suggestion-key";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { currentReopen } from "../reopen-receipt";
import prisma from "@/lib/prisma";
import { bumpSpaceVersion } from "@/lib/householdService";
import { requireAuthenticatedUser } from "@/lib/auth";

// A legacy request may be edited before its first replay. Capture the
// identity from the original content while it can still be matched.
type PreviousRequest = {
  linkedJournalEntryId: string | null;
  suggestionKey: string | null;
  requestText: string;
  notes: string | null;
  linkedScripture: string | null;
  subjectMemberId?: string | null;
};

function keyBeforeEdit(previous: PreviousRequest, subject?: string | null) {
  if (previous.suggestionKey || !previous.linkedJournalEntryId) return previous.suggestionKey;
  return suggestionKey(previous.linkedJournalEntryId, previous.requestText, previous.notes,
    previous.linkedScripture, previous.subjectMemberId ?? subject);
}

// A replay exclusively locks the journal entry while checking both tables.
// Edits and moves must wait for that replay before locking the prayer row.
async function lockSource(tx: Prisma.TransactionClient, scope: Prisma.Sql) {
  const [entry] = await tx.$queryRaw<{ subjectMemberId: string | null }[]>`
    SELECT "subjectMemberId" FROM "journalEntry"
    WHERE id = (SELECT r."linkedJournalEntryId" ${scope}) FOR KEY SHARE
  `;
  return entry;
}

type RouteContext = { params: Promise<{ requestId: string }> };

/**
 * PATCH /api/prayer-tracker/requests/[requestId]
 * Updates a request - handles both prayerPersonalRequest and prayerFamilyRequest
 * Supports moving requests between tables when linkedToFamily changes
 */
export async function PATCH(request: Request, context: RouteContext) {
  const { requestId } = await context.params;
  const body = (await request.json().catch(() => ({}))) as {
    requestText?: string;
    notes?: string | null;
    lastPrayedAt?: string | null;
    status?: "ACTIVE" | "ANSWERED" | "ARCHIVED";
    markAnswered?: boolean;
    expectedUpdatedAt?: string;
    reopenId?: string;
    undoReopenId?: string;
    isHouseholdRequest?: boolean; // Current table location
    linkedToFamily?: string; // New family assignment (if changed)
    originalLinkedToFamily?: string; // Original family assignment
  };
  const { userId: authenticatedUserId, errorResponse } = await requireAuthenticatedUser();
  if (errorResponse || !authenticatedUserId)
    return errorResponse ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const {
    requestText,
    notes,
    lastPrayedAt,
    status,
    markAnswered,
    expectedUpdatedAt,
    reopenId,
    undoReopenId,
    isHouseholdRequest,
    linkedToFamily,
    originalLinkedToFamily,
  } = body;

  const membership = await prisma.prayerMember.findFirst({ where: { appwriteUserId: authenticatedUserId } });
  if (!membership) return NextResponse.json({ error: "No family space found" }, { status: 404 });

  // Older tabs send an unconditional status. A delayed retry from one could
  // undo a partner’s newer answer or give a reopened request a second credit.
  const editsRequest = requestText !== undefined || notes !== undefined || lastPrayedAt !== undefined ||
    linkedToFamily !== undefined || originalLinkedToFamily !== undefined;
  const actions = [markAnswered, reopenId, undoReopenId].filter(value => value !== undefined).length;
  if (status !== undefined || actions > 1 || (actions && (editsRequest || !expectedUpdatedAt)) ||
      (markAnswered !== undefined && markAnswered !== true) ||
      (reopenId !== undefined && !z.string().uuid().safeParse(reopenId).success) ||
      (undoReopenId !== undefined && !z.string().uuid().safeParse(undoReopenId).success)) {
    return NextResponse.json({
      error: "Copy your edits, then refresh Prayer Tracker and check this request before saving again.",
    }, { status: 409 });
  }

  // Check if family assignment changed - if so, need to move between tables
  const familyChanged =
    linkedToFamily !== undefined && originalLinkedToFamily !== undefined && linkedToFamily !== originalLinkedToFamily;

  const wasHousehold = familyChanged ? originalLinkedToFamily === "household" : isHouseholdRequest;
  const scope = wasHousehold
    ? Prisma.sql`FROM "prayerPersonalRequest" r WHERE r.id = ${requestId} AND r."spaceId" = ${membership.spaceId}`
    : Prisma.sql`FROM "prayerFamilyRequest" r JOIN "prayerFamily" f ON f.id = r."familyId"
        WHERE r.id = ${requestId} AND f."spaceId" = ${membership.spaceId}`;

  if (familyChanged) {
    const destination = linkedToFamily === "household" ? null : await prisma.prayerFamily.findFirst({
      where: { id: linkedToFamily, spaceId: membership.spaceId },
      select: { id: true, familyName: true },
    });
    if (linkedToFamily !== "household" && !destination) {
      return NextResponse.json({ error: "Family not found in your space" }, { status: 404 });
    }

    // Copy the row returned by DELETE so a concurrent edit is included in the move.
    const created = await prisma.$transaction(async (tx) => {
      const source = await lockSource(tx, scope);
      const previous = wasHousehold
        ? await tx.prayerPersonalRequest.delete({
            where: { id: requestId, spaceId: membership.spaceId },
          })
        : await tx.prayerFamilyRequest.delete({
            where: { id: requestId, family: { spaceId: membership.spaceId } },
          });
      const data = {
        requestText: typeof requestText === "string" && requestText.trim() ? requestText.trim() : previous.requestText,
        notes: notes !== undefined ? (notes ? notes.trim() : null) : previous.notes,
        linkedScripture: previous.linkedScripture,
        linkedJournalEntryId: previous.linkedJournalEntryId,
        suggestionKey: keyBeforeEdit(previous, source?.subjectMemberId),
        dateAdded: previous.dateAdded,
        status: previous.status,
        lastPrayedAt: lastPrayedAt === undefined ? previous.lastPrayedAt : lastPrayedAt ? new Date(lastPrayedAt) : null,
        answeredAt: previous.answeredAt,
      };
      const moved = destination
        ? await tx.prayerFamilyRequest.create({ data: { ...data, familyId: destination.id } })
        : await tx.prayerPersonalRequest.create({
            data: { ...data, spaceId: membership.spaceId, requesterMemberId: membership.id, subjectMemberId: source?.subjectMemberId },
          });
      await bumpSpaceVersion(tx, membership.spaceId);
      return moved;
    }).catch((error: unknown) => {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") return null;
      throw error;
    });
    if (!created) return NextResponse.json({ error: "Request not found" }, { status: 404 });

    return NextResponse.json({
      id: created.id,
      requestText: created.requestText,
      notes: created.notes,
      linkedScripture: created.linkedScripture,
      lastPrayedAt: created.lastPrayedAt?.toISOString() || null,
      dateAdded: created.dateAdded.toISOString(),
      dateUpdated: created.dateUpdated.toISOString(),
      status: created.status,
      answeredAt: created.answeredAt?.toISOString() || null,
      familyId: destination?.id ?? null,
      familyName: destination?.familyName ?? null,
    });
  }

  // Normal update path (no family change)
  const data: Record<string, unknown> = {};

  if (typeof requestText === "string" && requestText.trim().length) {
    data.requestText = requestText.trim();
  }
  if (notes !== undefined) {
    data.notes = notes ? notes.trim() : null;
  }
  if (lastPrayedAt !== undefined) {
    data.lastPrayedAt = lastPrayedAt ? new Date(lastPrayedAt) : null;
  }

  if (Object.keys(data).length === 0 && !actions) {
    return NextResponse.json({ error: "No updates provided" }, { status: 400 });
  }

  const updated = await prisma.$transaction(async tx => {
    const source = await lockSource(tx, scope);
    const [previous] = await tx.$queryRaw<(PreviousRequest & {
      status: string; answeredAt: Date | null; dateUpdated: Date; reopenReceipt: Prisma.JsonValue;
    })[]>`
      SELECT r.* ${scope} FOR UPDATE OF r
    `;
    if (!previous) return null;

    const target = {
      where: { id: requestId },
      omit: { linkedJournalEntryId: true, suggestionKey: true, reopenReceipt: true },
    } as const;
    // Replay only the same committed action, without changing dates, shared
    // revision, analytics or either partner’s lifetime count.
    const receipt = currentReopen(previous, membership.id);
    const wasAnswered = previous.status === "ANSWERED";
    if ((markAnswered && wasAnswered) ||
        (receipt && (wasAnswered ? undoReopenId : reopenId) === receipt.id)) {
      return isHouseholdRequest
        ? tx.prayerPersonalRequest.findUniqueOrThrow(target)
        : tx.prayerFamilyRequest.findUniqueOrThrow(target);
    }
    if (actions && (previous.dateUpdated.toISOString() !== expectedUpdatedAt ||
        previous.status !== (reopenId ? "ANSWERED" : "ACTIVE") ||
        (undoReopenId && receipt?.id !== undoReopenId))) {
      return "conflict";
    }

    // Consecutive status changes can land in the same millisecond.
    const now = new Date(Math.max(Date.now(), previous.dateUpdated.getTime() + 1));
    data.dateUpdated = now;
    data.reopenReceipt = Prisma.DbNull;
    if (reopenId) {
      data.status = "ACTIVE";
      data.answeredAt = null;
      data.reopenReceipt = {
        id: reopenId, memberId: membership.id,
        answeredAt: previous.answeredAt?.toISOString() ?? null, changedAt: now.toISOString(),
      };
    } else if (undoReopenId && receipt) {
      data.status = "ANSWERED";
      data.answeredAt = receipt.answeredAt;
      data.reopenReceipt = { ...receipt, changedAt: now.toISOString() };
    } else if (markAnswered) {
      data.status = "ANSWERED";
      data.answeredAt = now;
      data.lastPrayedAt = now;
      await tx.analyticsEngagementEvent.create({
        data: { feature: "prayer", step: "request_answered", channel: "web", flowId: crypto.randomUUID() },
      });
    }
    const change = {
      ...target,
      data: { ...data, suggestionKey: keyBeforeEdit(previous, source?.subjectMemberId) },
    };
    const saved = isHouseholdRequest
      ? await tx.prayerPersonalRequest.update(change)
      : await tx.prayerFamilyRequest.update(change);

    // Lock prayer rows, household, then profiles in the same order as journal deletion.
    await bumpSpaceVersion(tx, membership.spaceId);
    const profiles = new Set([authenticatedUserId]);
    if (markAnswered) {
      const members = await tx.prayerMember.findMany({
        where: { spaceId: membership.spaceId }, select: { appwriteUserId: true },
      });
      for (const member of members) if (member.appwriteUserId) profiles.add(member.appwriteUserId);
    }

    // Account sync replaces missing profiles' placeholders on sign-in.
    for (const appwriteUserId of profiles) {
      const count = isHouseholdRequest ? "answeredPersonalCount" : "answeredFamilyCount";
      await tx.userProfile.upsert({
        where: { appwriteUserId },
        update: {
          ...(markAnswered && { [count]: { increment: 1 } }),
          ...(appwriteUserId === authenticatedUserId && { lastSeenAt: now }),
        },
        create: { appwriteUserId, displayName: "User", [count]: markAnswered ? 1 : 0, lastSeenAt: now },
      });
    }
    return saved;
  });
  if (updated === "conflict") {
    return NextResponse.json({
      error: "This request changed. Check the latest details before trying again.",
    }, { status: 409 });
  }
  if (!updated) return NextResponse.json({ error: "Request not found" }, { status: 404 });
  return NextResponse.json(updated);
}

/**
 * DELETE /api/prayer-tracker/requests/[requestId]
 * Deletes a request - handles both types
 */
export async function DELETE(request: Request, context: RouteContext) {
  const { requestId } = await context.params;
  const body = await request.json().catch(() => ({}));
  const { userId: authenticatedUserId, errorResponse } = await requireAuthenticatedUser();
  if (errorResponse || !authenticatedUserId)
    return errorResponse ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const isHouseholdRequest = body?.isHouseholdRequest;

  const membership = await prisma.prayerMember.findFirst({ where: { appwriteUserId: authenticatedUserId } });
  if (!membership) return NextResponse.json({ error: "No family space found" }, { status: 404 });

  const deleted = await prisma.$transaction(async (tx) => {
    const { count } = isHouseholdRequest
      ? await tx.prayerPersonalRequest.deleteMany({ where: { id: requestId, spaceId: membership.spaceId } })
      : await tx.prayerFamilyRequest.deleteMany({ where: { id: requestId, family: { spaceId: membership.spaceId } } });
    if (count) await bumpSpaceVersion(tx, membership.spaceId);
    return count;
  });
  if (!deleted) return NextResponse.json({ error: "Request not found" }, { status: 404 });

  return NextResponse.json({ ok: true });
}
