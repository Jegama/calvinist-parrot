import { NextResponse } from "next/server";
import { suggestionKey } from "@/app/prayer-tracker/suggestion-key";
import { Prisma } from "@prisma/client";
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
    isHouseholdRequest,
    linkedToFamily,
    originalLinkedToFamily,
  } = body;

  const membership = await prisma.prayerMember.findFirst({ where: { appwriteUserId: authenticatedUserId } });
  if (!membership) return NextResponse.json({ error: "No family space found" }, { status: 404 });

  // Older tabs include the status and prayer date on every save. Only an
  // explicit status action may reopen a request that a partner just answered.
  const editsRequest = requestText !== undefined || notes !== undefined || lastPrayedAt !== undefined ||
    linkedToFamily !== undefined || originalLinkedToFamily !== undefined;
  if (status !== undefined && editsRequest) {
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
  if (!markAnswered && lastPrayedAt !== undefined) {
    data.lastPrayedAt = lastPrayedAt ? new Date(lastPrayedAt) : null;
  }

  if (!markAnswered && status) {
    data.status = status;
    if (status === "ACTIVE") {
      data.answeredAt = null;
    }
  }

  if (Object.keys(data).length === 0 && !markAnswered) {
    return NextResponse.json({ error: "No updates provided" }, { status: 400 });
  }

  const updated = await prisma.$transaction(async tx => {
    const source = await lockSource(tx, scope);
    const [previous] = await tx.$queryRaw<(PreviousRequest & { status: string })[]>`
      SELECT r.* ${scope} FOR UPDATE OF r
    `;
    if (!previous) return null;

    const target = {
      where: { id: requestId },
      omit: { linkedJournalEntryId: true, suggestionKey: true },
    } as const;
    // A second tap must preserve the original timestamps and household revision.
    const answered = markAnswered && previous.status !== "ANSWERED";
    if (markAnswered && !answered && !Object.keys(data).length) {
      return isHouseholdRequest
        ? tx.prayerPersonalRequest.findUniqueOrThrow(target)
        : tx.prayerFamilyRequest.findUniqueOrThrow(target);
    }

    const now = new Date();
    if (answered) {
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
    if (answered) {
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
          ...(answered && { [count]: { increment: 1 } }),
          ...(appwriteUserId === authenticatedUserId && { lastSeenAt: now }),
        },
        create: { appwriteUserId, displayName: "User", [count]: answered ? 1 : 0, lastSeenAt: now },
      });
    }
    return saved;
  });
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
