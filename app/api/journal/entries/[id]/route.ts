// app/api/journal/entries/[id]/route.ts
// GET: Entry detail including AI outputs
// PATCH: Update tags/title

import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { leaseExpiry, reflectionStatus } from "@/lib/journal-reflection";
import { checkJournalScope } from "@/lib/journal-write";
import {
  type Call1Output,
  type Call2Output,
} from "@/types/journal";
import { requireAuthenticatedUser } from "@/lib/auth";

/**
 * GET /api/journal/entries/[id]
 * Fetches a single journal entry with AI outputs
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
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
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  // Fetch entry
  const entry = await prisma.journalEntry.findUnique({
    where: { id },
    include: {
      aiOutput: true,
      reflectionLease: leaseExpiry,
    },
  });

  if (!entry || entry.entryType !== "PERSONAL") {
    return NextResponse.json({ error: "Entry not found" }, { status: 404 });
  }

  // Verify ownership
  if (entry.authorProfileId !== profile.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
  }

  return NextResponse.json({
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
        modelInfo: entry.aiOutput.modelInfo,
        createdAt: entry.aiOutput.createdAt.toISOString(),
      }
      : null,
    generationStatus: reflectionStatus(entry),
  });
}

/**
 * PATCH /api/journal/entries/[id]
 * Updates tags on an entry
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  try {
    const body = await request.json();
    const { tags } = body;

    const { userId: authenticatedUserId, errorResponse } = await requireAuthenticatedUser();
    if (errorResponse || !authenticatedUserId)
      return errorResponse ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    // Get user profile
    const profile = await prisma.userProfile.findUnique({
      where: { appwriteUserId: authenticatedUserId },
    });

    if (!profile) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    // Fetch entry to verify ownership
    const entry = await prisma.journalEntry.findUnique({
      where: { id },
    });

    if (!entry || entry.entryType !== "PERSONAL") {
      return NextResponse.json({ error: "Entry not found" }, { status: 404 });
    }

    if (entry.authorProfileId !== profile.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }

    // Update entry
    const updatedEntry = await prisma.journalEntry.update({
      where: { id },
      data: {
        tags: tags !== undefined ? tags : entry.tags,
      },
    });

    return NextResponse.json({
      id: updatedEntry.id,
      entryDate: updatedEntry.entryDate.toISOString(),
      entryText: updatedEntry.entryText,
      tags: updatedEntry.tags,
      updatedAt: updatedEntry.updatedAt.toISOString(),
    });
  } catch (error) {
    console.error("Error updating journal entry:", error);
    return NextResponse.json(
      { error: "Failed to update journal entry" },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/journal/entries/[id]
 * Deletes a journal entry
 */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  void request;
  const { userId: authenticatedUserId, errorResponse } = await requireAuthenticatedUser();
  if (errorResponse || !authenticatedUserId)
    return errorResponse ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  // Get user profile
  const profile = await prisma.userProfile.findUnique({
    where: { appwriteUserId: authenticatedUserId },
  });

  if (!profile) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  // Fetch entry to verify ownership
  const entry = await prisma.journalEntry.findUnique({
    where: { id },
  });

  if (!entry || entry.entryType !== "PERSONAL") {
    return NextResponse.json({ error: "Entry not found" }, { status: 404 });
  }

  if (entry.authorProfileId !== profile.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
  }

  // Delete entry (cascade will delete AI output) and decrement counter atomically
  await prisma.$transaction(async (tx) => {
    await tx.journalEntry.delete({
      where: { id },
    });

    await tx.userProfile.update({
      where: { id: profile.id },
      data: { journalEntriesCount: { decrement: 1 } },
    });
  });

  return NextResponse.json({ success: true });
}
