// app/api/journal/entries/route.ts
// GET: List entries with filters (date range, tags, text search, pagination)
// POST: Create entry + stream AI results progressively with parallel calls

import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { checkJournalScope, createJournalEntry } from "@/lib/journal-write";
import { journalWordError } from "@/lib/journal-words";
import prisma from "@/lib/prisma";
import { getMembershipForUser } from "@/lib/householdService";
import { getRecentEntryContext } from "@/utils/journal/llm";
import { processJournalEntry } from "@/utils/journal/process-entry";
import { leaseExpiry, reflectionStatus, reflectionStream } from "@/lib/journal-reflection";
import type { Call1Output, Call2Output } from "@/types/journal";
import { requireAuthenticatedUser } from "@/lib/auth";

export const maxDuration = 300;

/**
 * GET /api/journal/entries
 * Fetches journal entries with optional filters
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const page = parseInt(searchParams.get("page") || "1", 10);
  const requestedLimit = parseInt(searchParams.get("limit") || "20", 10);
  const tags = searchParams.get("tags")?.split(",").filter(Boolean);
  const search = searchParams.get("search")?.trim();
  const startDate = searchParams.get("startDate");
  const endDate = searchParams.get("endDate");

  const { userId, errorResponse } = await requireAuthenticatedUser();
  if (errorResponse) return errorResponse;
  const mismatch = await checkJournalScope(request, userId);
  if (mismatch) return mismatch;

  const limit = Number.isFinite(requestedLimit)
    ? Math.min(Math.max(requestedLimit, 1), 50)
    : 20;

  // Get user profile
  const profile = await prisma.userProfile.findUnique({
    where: { appwriteUserId: userId },
  });

  if (!profile) {
    return NextResponse.json({ entries: [], total: 0 });
  }

  // Build where clause
  const where: Prisma.journalEntryWhereInput = {
    authorProfileId: profile.id,
    entryType: "PERSONAL",
  };

  if (tags && tags.length > 0) {
    where.tags = { hasSome: tags };
  }

  if (search) {
    // Both filters use PostgreSQL LIKE patterns. Search for literal text.
    const term = search.replace(/[\\%_]/g, "\\$&");
    where.OR = [
      { entryText: { contains: term, mode: "insensitive" } },
      { aiOutput: { call1: { path: ["title"], string_contains: term, mode: "insensitive" } } },
    ];
  }

  if (startDate || endDate) {
    where.entryDate = {
      ...(startDate && { gte: new Date(startDate) }),
      ...(endDate && { lte: new Date(endDate) }),
    };
  }

  // Fetch entries with pagination
  const [entries, total] = await Promise.all([
    prisma.journalEntry.findMany({
      where,
      include: {
        reflectionLease: leaseExpiry,
        aiOutput: {
          select: {
            call1: true,
            call2: true,
            modelInfo: true,
          },
        },
      },
      orderBy: { entryDate: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.journalEntry.count({ where }),
  ]);

  // Transform for response
  const transformedEntries = entries.map((entry) => ({
    id: entry.id,
    entryDate: entry.entryDate.toISOString(),
    entryText: entry.entryText,
    tags: entry.tags,
    createdAt: entry.createdAt.toISOString(),
    updatedAt: entry.updatedAt.toISOString(),
    aiOutput: entry.aiOutput
      ? {
        call1: entry.aiOutput.call1 as Call1Output | null,
        call2: entry.aiOutput.call2 as Call2Output | null,
      }
      : null,
    generationStatus: reflectionStatus(entry),
  }));

  return NextResponse.json({
    entries: transformedEntries,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  });
}

/**
 * POST /api/journal/entries
 * Creates a new journal entry and triggers AI processing with streaming
 */
export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { entryText, entryDate } = body;

    const { userId: authenticatedUserId, errorResponse } = await requireAuthenticatedUser();
    if (errorResponse || !authenticatedUserId)
      return errorResponse ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    if (typeof entryText !== "string" || !entryText) {
      return NextResponse.json(
        { error: "Missing entryText" },
        { status: 400 }
      );
    }

    const error = journalWordError(entryText);
    if (error) return NextResponse.json({ error }, { status: 400 });

    const mismatch = await checkJournalScope(request, authenticatedUserId);
    if (mismatch) return mismatch;

    // Omitted dates use the database default. Only an explicit date is
    // part of the snapshot a later retry must match.
    const requestedDate = typeof entryDate === "string" || typeof entryDate === "number"
      ? new Date(entryDate) : undefined;
    if (entryDate != null && (!requestedDate || Number.isNaN(requestedDate.getTime()))) {
      return NextResponse.json({ error: "Invalid entry date." }, { status: 400 });
    }

    // Get user profile
    const profile = await prisma.userProfile.findUnique({
      where: { appwriteUserId: authenticatedUserId },
    });

    if (!profile) {
      return NextResponse.json(
        { error: "User profile not found" },
        { status: 404 }
      );
    }

    // Get household membership (optional)
    const membership = await getMembershipForUser(authenticatedUserId);
    const spaceId = membership?.spaceId || null;

    const entry = await createJournalEntry(body.draftId, {
      authorProfileId: profile.id, spaceId, entryText, entryType: "PERSONAL", tags: [],
      entryDate: requestedDate,
    });
    if (entry instanceof Response) return entry;

    return reflectionStream(entry, async send => {
      send({
        type: "entry_created",
        entry: {
          id: entry.id,
          entryDate: entry.entryDate.toISOString(),
          entryText: entry.entryText,
          tags: entry.tags,
          createdAt: entry.createdAt.toISOString(),
          updatedAt: entry.updatedAt.toISOString(),
          aiOutput: null,
          generationStatus: "pending",
        },
      });
      const recentContext = await getRecentEntryContext(profile.id, 5);
      await processJournalEntry(entry, recentContext, send);
    });
  } catch (error) {
    console.error("Error creating journal entry:", error);
    return NextResponse.json(
      { error: "Failed to create journal entry" },
      { status: 500 }
    );
  }
}
