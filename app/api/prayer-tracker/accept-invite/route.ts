import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireAuthenticatedUser } from "@/lib/auth";
import { bumpSpaceVersion, getHouseholdFirstNames, membershipForSetup, withHouseholdName } from "@/lib/householdService";

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const { shareCode, displayName } = body as {
    shareCode?: string;
    displayName?: string;
  };
  const { userId: authenticatedUserId, errorResponse } = await requireAuthenticatedUser();
  if (errorResponse || !authenticatedUserId)
    return errorResponse ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!shareCode) return NextResponse.json({ error: "Missing shareCode" }, { status: 400 });

  const joined = await prisma.$transaction(async tx => {
    const existing = await membershipForSetup(tx, authenticatedUserId);
    const space = await tx.prayerFamilySpace.findFirst({ where: { shareCode } });
    if (!space) return NextResponse.json({ error: "Invalid share code" }, { status: 404 });
    if (existing) {
      if (existing.spaceId !== space.id) {
        return NextResponse.json({ error: "You already belong to another household. Refresh to see it." }, { status: 409 });
      }
      const { space: current, ...member } = existing;
      return { space: current, member };
    }

    const member = await tx.prayerMember.create({
      data: {
        spaceId: space.id,
        appwriteUserId: authenticatedUserId,
        displayName: displayName?.trim() || "Spouse",
        role: "MEMBER",
      },
    });
    await bumpSpaceVersion(tx, space.id);
    return { space, member };
  });
  if (joined instanceof NextResponse) return joined;
  const { space, member } = joined;

  await prisma.userProfile
    .update({
      where: { appwriteUserId: authenticatedUserId },
      data: { defaultSpaceId: space.id, lastSeenAt: new Date() },
    })
    .catch(() => null);

  return NextResponse.json({ space, membership: withHouseholdName(member, await getHouseholdFirstNames(space.id)) });
}
