import { currentReopen } from "./reopen-receipt";
import { NextResponse } from "next/server";
import { ARCHIVED_CATEGORY } from "@/app/prayer-tracker/constants";
import { suggestionKey } from "@/app/prayer-tracker/suggestion-key";
import { recordJournalFollowOn } from "@/lib/analytics/engagement-journal";
import { bumpSpaceVersion } from "@/lib/householdService";
import prisma from "@/lib/prisma";
import { requireAuthenticatedUser } from "@/lib/auth";

/**
 * GET /api/prayer-tracker/requests
 * Fetches all requests (both household and family-specific) for the user's space
 * Returns a unified array with familyId to distinguish between types
 * Privacy: linkedJournalEntryId is only returned if user is the entry author OR entry is DISCIPLESHIP type
 */
export async function GET() {
  const { errorResponse, userId } = await requireAuthenticatedUser();
  if (errorResponse || !userId) return errorResponse ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // Get user profile for privacy checks (authorProfileId uses profile.id, not appwrite userId)
  const profile = await prisma.userProfile.findUnique({
    where: { appwriteUserId: userId },
    select: { id: true },
  });

  const membership = await prisma.prayerMember.findFirst({ where: { appwriteUserId: userId } });
  if (!membership) return NextResponse.json([]);

  // Fetch household requests (prayerPersonalRequest) with linked entry for privacy check
  const householdRequests = await prisma.prayerPersonalRequest.findMany({
    where: { spaceId: membership.spaceId, status: { not: "ARCHIVED" } },
    include: {
      linkedEntry: {
        select: {
          id: true,
          entryType: true,
          authorProfileId: true,
        },
      },
    },
    orderBy: [{ dateUpdated: "desc" }],
  });

  // Fetch family-specific requests (prayerFamilyRequest) with family details and linked entry
  const familyRequestsRaw = await prisma.prayerFamilyRequest.findMany({
    where: {
      family: { spaceId: membership.spaceId },
      status: { not: "ARCHIVED" },
    },
    include: {
      family: {
        select: {
          id: true,
          familyName: true,
        },
      },
      linkedEntry: {
        select: {
          id: true,
          entryType: true,
          authorProfileId: true,
        },
      },
    },
    orderBy: [{ dateUpdated: "desc" }],
  });

  // Helper to check if user can see the linked entry
  const canSeeLinkedEntry = (entry: { entryType: string; authorProfileId: string } | null): boolean => {
    if (!entry) return false;
    // DISCIPLESHIP entries are household-shared
    if (entry.entryType === "DISCIPLESHIP") return true;
    // PERSONAL entries are only visible to the author (compare profile.id, not appwrite userId)
    return profile ? entry.authorProfileId === profile.id : false;
  };

  // Transform to unified format
  const unifiedRequests = [
    // Household requests (familyId = null)
    ...householdRequests.map((req) => {
      const showLink = canSeeLinkedEntry(req.linkedEntry);
      return {
        id: req.id,
        requestText: req.requestText,
        notes: req.notes,
        linkedScripture: req.linkedScripture,
        lastPrayedAt: req.lastPrayedAt?.toISOString() || null,
        dateAdded: req.dateAdded.toISOString(),
        dateUpdated: req.dateUpdated.toISOString(),
        reopenId: currentReopen(req, membership.id)?.id ?? null,
        status: req.status,
        answeredAt: req.answeredAt?.toISOString() || null,
        familyId: null,
        familyName: null,
        // Phase 4: Cross-linking (privacy-aware)
        suggestionKey: showLink ? req.suggestionKey : null,
        linkedJournalEntryId: showLink ? req.linkedJournalEntryId : null,
        linkedEntryType: showLink && req.linkedEntry ? req.linkedEntry.entryType : null,
        subjectMemberId: req.subjectMemberId,
      };
    }),
    // Family-specific requests
    ...familyRequestsRaw.map((req) => {
      const showLink = canSeeLinkedEntry(req.linkedEntry);
      return {
        id: req.id,
        requestText: req.requestText,
        notes: req.notes,
        linkedScripture: req.linkedScripture,
        lastPrayedAt: req.lastPrayedAt?.toISOString() || null,
        dateAdded: req.dateAdded.toISOString(),
        dateUpdated: req.dateUpdated.toISOString(),
        reopenId: currentReopen(req, membership.id)?.id ?? null,
        status: req.status,
        answeredAt: req.answeredAt?.toISOString() || null,
        familyId: req.familyId,
        familyName: req.family.familyName,
        // Phase 4: Cross-linking (privacy-aware)
        suggestionKey: showLink ? req.suggestionKey : null,
        linkedJournalEntryId: showLink ? req.linkedJournalEntryId : null,
        linkedEntryType: showLink && req.linkedEntry ? req.linkedEntry.entryType : null,
      };
    }),
  ];

  // Sort by dateUpdated descending
  unifiedRequests.sort((a, b) => {
    return new Date(b.dateAdded).getTime() - new Date(a.dateAdded).getTime();
  });

  return NextResponse.json(unifiedRequests);
}

async function findLinkableJournalEntry(id: string, userId: string, spaceId: string) {
  const entry = await prisma.journalEntry.findUnique({
    where: { id },
    select: { id: true, entryType: true, spaceId: true, authorProfileId: true, subjectMemberId: true },
  });
  if (!entry) return null;
  if (entry.entryType === "DISCIPLESHIP") return entry.spaceId === spaceId ? entry : null;

  // A personal entry can predate household membership and belongs to its author.
  const author = await prisma.userProfile.findUnique({
    where: { id: entry.authorProfileId, appwriteUserId: userId },
    select: { id: true },
  });
  return author ? entry : null;
}

/**
 * POST /api/prayer-tracker/requests
 * Creates a request - routes to either prayerPersonalRequest or prayerFamilyRequest
 * based on the linkedToFamily field
 * Phase 4: Accepts optional linkedJournalEntryId and subjectMemberId for cross-linking
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  type CreateRequestPayload = {
    requestText?: string;
    notes?: string | null;
    linkedScripture?: string | null;
    linkedToFamily?: string; // "household" or a familyId
    // Phase 4: Cross-linking fields
    linkedJournalEntryId?: string | null;
    subjectMemberId?: string | null;
  };

  const payload = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const { requestText, notes, linkedScripture, linkedToFamily, linkedJournalEntryId, subjectMemberId }: CreateRequestPayload = {
    requestText: typeof payload.requestText === "string" ? payload.requestText : undefined,
    notes:
      typeof payload.notes === "string"
        ? payload.notes
        : payload.notes === null
        ? null
        : undefined,
    linkedScripture:
      typeof payload.linkedScripture === "string"
        ? payload.linkedScripture
        : payload.linkedScripture === null
        ? null
        : undefined,
    linkedToFamily: typeof payload.linkedToFamily === "string" ? payload.linkedToFamily : "household",
    linkedJournalEntryId: typeof payload.linkedJournalEntryId === "string" ? payload.linkedJournalEntryId : null,
    subjectMemberId: typeof payload.subjectMemberId === "string" ? payload.subjectMemberId : null,
  };

  const { userId: authenticatedUserId, errorResponse } = await requireAuthenticatedUser();
  if (errorResponse || !authenticatedUserId)
    return errorResponse ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  if (!requestText)
    return NextResponse.json({ error: "Missing requestText" }, { status: 400 });

  const membership = await prisma.prayerMember.findFirst({ where: { appwriteUserId: authenticatedUserId } });
  if (!membership) return NextResponse.json({ error: "No family space found" }, { status: 404 });

  const linkedEntry = linkedJournalEntryId
    ? await findLinkableJournalEntry(linkedJournalEntryId, authenticatedUserId, membership.spaceId)
    : null;

  const unavailable = () => NextResponse.json({
    error: "This journal entry is no longer available. Reopen your journal to check the source.",
  }, { status: 409 });
  if (linkedJournalEntryId && !linkedEntry) return unavailable();

  // Route to appropriate table based on linkedToFamily
  if (linkedToFamily === "household" || !linkedToFamily) {
    // Create household request
    const created = await prisma.$transaction(async (tx) => {
      const key = linkedEntry ? suggestionKey(linkedEntry.id, requestText, notes, linkedScripture, subjectMemberId) : null;
      if (linkedEntry && key) {
        // Moves and entry deletion take this lock first, so retries see either
        // the original request or its new location, never a gap between them.
        const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM "journalEntry" WHERE id = ${linkedEntry.id} FOR UPDATE
        `;
        if (!locked.length) return null;
        const feature = linkedEntry.entryType === "PERSONAL" ? "personal_journal" : "heritage_journal";
        await recordJournalFollowOn(tx, feature, "prayer_saved", linkedEntry.id);

        // A moved request keeps its identity. Check both destinations before
        // adopting any older copy whose text happens to match.
        const source = { linkedJournalEntryId: linkedEntry.id };
        const household = { ...source, spaceId: membership.spaceId };
        const family = { ...source, family: { spaceId: membership.spaceId } };
        const include = { family: { select: { familyName: true } } } as const;
        const existing = await tx.prayerPersonalRequest.findFirst({ where: { ...household, suggestionKey: key } });
        if (existing) return existing;
        const moved = await tx.prayerFamilyRequest.findFirst({ where: { ...family, suggestionKey: key }, include });
        if (moved) return { ...moved, subjectMemberId: null };

        const legacy = { suggestionKey: null, requestText, notes: notes || null, linkedScripture: linkedScripture || null };
        // Older moves back from a family lost the child ID. Restore it only
        // when the validated Heritage entry identifies the same child.
        const restoreSubject = subjectMemberId && linkedEntry.entryType === "DISCIPLESHIP" &&
          linkedEntry.subjectMemberId === subjectMemberId;
        const original = await tx.prayerPersonalRequest.findFirst({
          where: {
            ...household, ...legacy,
            OR: [{ subjectMemberId: subjectMemberId || null }, ...(restoreSubject ? [{ subjectMemberId: null }] : [])],
          },
          orderBy: [{ subjectMemberId: { sort: "asc", nulls: "last" } }, { id: "asc" }],
        });
        if (original) {
          return tx.prayerPersonalRequest.update({
            where: { id: original.id }, data: { suggestionKey: key, subjectMemberId: subjectMemberId || null },
          });
        }
        const linked = await tx.prayerFamilyRequest.findFirst({
          where: { ...family, ...legacy }, include, orderBy: { id: "asc" },
        });
        if (linked) {
          await tx.prayerFamilyRequest.updateMany({
            where: { id: linked.id, suggestionKey: null }, data: { suggestionKey: key },
          });
          return { ...linked, subjectMemberId: null };
        }
      }
      const saved = await tx.prayerPersonalRequest.create({
        data: {
          spaceId: membership.spaceId,
          suggestionKey: key,
          requestText,
          notes: notes || null,
          linkedScripture: linkedScripture || null,
          requesterMemberId: membership.id,
          linkedJournalEntryId: linkedEntry?.id ?? null,
          subjectMemberId: subjectMemberId || null,
        },
      });
      await bumpSpaceVersion(tx, membership.spaceId);
      return saved;
    });
    if (!created) return unavailable();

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
      familyId: "familyId" in created ? created.familyId : null,
      familyName: "family" in created ? created.family.familyName : null,
      linkedJournalEntryId: created.linkedJournalEntryId,
      linkedEntryType: linkedEntry?.entryType ?? null,
      subjectMemberId: created.subjectMemberId,
    });
  } else {
    const saved = await prisma.$transaction(async tx => {
      // A partner may archive or remove this family while the form is open.
      // Keep the destination active until the request and its shared version commit.
      const [family] = await tx.$queryRaw<{ familyName: string }[]>`
        SELECT "familyName" FROM "prayerFamily"
        WHERE id = ${linkedToFamily} AND "spaceId" = ${membership.spaceId}
          AND "archivedAt" IS NULL AND "categoryTag" IS DISTINCT FROM ${ARCHIVED_CATEGORY}
        FOR SHARE
      `;
      if (!family) return null;
      const created = await tx.prayerFamilyRequest.create({
        data: {
          familyId: linkedToFamily,
          requestText,
          notes: notes || null,
          linkedScripture: linkedScripture || null,
          linkedJournalEntryId: linkedEntry?.id ?? null,
        },
      });
      await bumpSpaceVersion(tx, membership.spaceId);
      return { created, family };
    });
    if (!saved) {
      return NextResponse.json({ error: "This family is no longer available. Choose another family." }, { status: 404 });
    }
    const { created, family } = saved;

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
      familyId: created.familyId,
      familyName: family.familyName,
      linkedJournalEntryId: created.linkedJournalEntryId,
      linkedEntryType: linkedEntry?.entryType ?? null,
    });
  }
}
