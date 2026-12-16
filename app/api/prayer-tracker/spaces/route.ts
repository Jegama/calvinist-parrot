import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { DEFAULT_ADULT_CAPACITY } from "@/app/prayer-tracker/constants";
import { requireAuthenticatedUser } from "@/lib/auth";
import { bumpSpaceVersion, getHouseholdForUser, getHouseholdFirstNames, membershipForSetup, withHouseholdName } from "@/lib/householdService";

function generateShareCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijklmnopqrstuvwxy123456789-*";
  let out = "";
  for (let i = 0; i < 20; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

export async function GET(request: Request) {
  void request;
  const { userId, errorResponse } = await requireAuthenticatedUser();
  if (errorResponse || !userId) return errorResponse ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const household = await getHouseholdForUser(userId);
  if (!household) return NextResponse.json({ space: null, membership: null });
  const { space, membership } = household;
  return NextResponse.json({ space, membership: { ...membership, space } });
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const { displayName, spaceName } = body as {
    displayName?: string;
    spaceName?: string;
  };
  const { userId: authenticatedUserId, errorResponse } = await requireAuthenticatedUser();
  if (errorResponse || !authenticatedUserId)
    return errorResponse ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { space, member, created } = await prisma.$transaction(async tx => {
    const existing = await membershipForSetup(tx, authenticatedUserId);
    if (existing) return { space: existing.space, member: existing, created: false };

    const shareCode = generateShareCode();
    const resolvedSpaceName = spaceName?.trim() ? spaceName.trim() : `${displayName || "Family"}'s Prayer Space`;

    const { members: [member], ...space } = await tx.prayerFamilySpace.create({
      data: {
        shareCode,
        createdByUserId: authenticatedUserId,
        spaceName: resolvedSpaceName,
        version: 1,
        members: {
          create: {
            appwriteUserId: authenticatedUserId,
            displayName: displayName?.trim() || "You",
            role: "OWNER",
            assignmentCapacity: DEFAULT_ADULT_CAPACITY,
            assignmentCount: 0,
          },
        },
      },
      include: { members: true },
    });
    return { space, member, created: true };
  });

  if (created) {
    await prisma.userProfile
      .update({
        where: { appwriteUserId: authenticatedUserId },
        data: { defaultSpaceId: space.id, lastSeenAt: new Date() },
      })
      .catch(() => null);
  }

  return NextResponse.json({ space, membership: withHouseholdName(member, await getHouseholdFirstNames(space.id)) });
}

// PATCH: Rename space (owner only)
export async function PATCH(request: Request) {
  const body = await request.json().catch(() => ({}));
  const { spaceId, spaceName } = body as { spaceId?: string; spaceName?: string };
  const { userId: authenticatedUserId, errorResponse } = await requireAuthenticatedUser();
  if (errorResponse || !authenticatedUserId)
    return errorResponse ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!spaceId || !spaceName)
    return NextResponse.json({ error: "Missing spaceId or spaceName" }, { status: 400 });

  // Only owner can rename
  const member = await prisma.prayerMember.findFirst({
    where: { appwriteUserId: authenticatedUserId, spaceId },
    include: { space: true },
  });
  if (!member || member.role !== "OWNER") return NextResponse.json({ error: "Only owner can rename" }, { status: 403 });

  const trimmedName = spaceName.trim();
  if (member.space.spaceName === trimmedName) return NextResponse.json({ space: member.space });

  const updated = await prisma.prayerFamilySpace.update({
    where: { id: spaceId },
    data: { spaceName: trimmedName, version: { increment: 1 } },
  });
  return NextResponse.json({ space: updated });
}

// DELETE: Leave or remove member (with owner transfer if needed)
export async function DELETE(request: Request) {
  const body = await request.json().catch(() => ({}));
  const { spaceId, removeMemberId, transferToMemberId } = body as {
    spaceId?: string;
    removeMemberId?: string; // if owner is removing another member
    transferToMemberId?: string; // if owner is leaving, must transfer
  };
  const { userId: authenticatedUserId, errorResponse } = await requireAuthenticatedUser();
  if (errorResponse || !authenticatedUserId)
    return errorResponse ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!spaceId) return NextResponse.json({ error: "Missing spaceId" }, { status: 400 });

  const member = await prisma.prayerMember.findFirst({ where: { appwriteUserId: authenticatedUserId, spaceId } });
  if (!member) return NextResponse.json({ error: "Not a member" }, { status: 403 });

  // Owner removing another member
  if (removeMemberId && member.role === "OWNER") {
    if (removeMemberId === member.id)
      return NextResponse.json({ error: "Owner cannot remove self this way" }, { status: 400 });

    const targetMember = await prisma.prayerMember.findFirst({ where: { id: removeMemberId, spaceId } });
    if (!targetMember) return NextResponse.json({ error: "Member not found in this space" }, { status: 404 });

    await prisma.$transaction([
      prisma.prayerMember.delete({ where: { id: targetMember.id } }),
      bumpSpaceVersion(prisma, spaceId),
    ]);
    return NextResponse.json({ success: true });
  }

  // Owner leaving: must transfer ownership
  if (member.role === "OWNER") {
    if (!transferToMemberId)
      return NextResponse.json({ error: "Must transfer ownership before leaving" }, { status: 400 });
    const targetMember = await prisma.prayerMember.findFirst({ where: { id: transferToMemberId, spaceId } });
    if (!targetMember) return NextResponse.json({ error: "Transfer target must be in this space" }, { status: 404 });

    await prisma.$transaction([
      prisma.prayerMember.update({ where: { id: targetMember.id }, data: { role: "OWNER" } }),
      prisma.prayerMember.delete({ where: { id: member.id } }),
      bumpSpaceVersion(prisma, spaceId),
    ]);
    return NextResponse.json({ success: true, transferred: targetMember.id });
  }

  // Regular member leaving
  await prisma.$transaction([
    prisma.prayerMember.delete({ where: { id: member.id } }),
    bumpSpaceVersion(prisma, spaceId),
  ]);
  return NextResponse.json({ success: true });
}
