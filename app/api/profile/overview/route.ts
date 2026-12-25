import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireAuthenticatedUser } from "@/lib/auth";
import { getUserProfileForAppwriteUser, toPublicProfile, upsertUserProfileFromAppwriteUser } from "@/lib/user-profile";
import { getHouseholdForUser } from "@/lib/householdService";

export async function GET(request: Request) {
  void request;
  const { user, userId, errorResponse } = await requireAuthenticatedUser();
  if (errorResponse || !user) {
    return errorResponse ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const [questions, existing, household] = await Promise.all([
    prisma.questionHistory.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
    }),
    getUserProfileForAppwriteUser(user),
    getHouseholdForUser(userId),
  ]);

  // Even a legacy account needs a profile ID to guard settings edits.
  const profile = existing ?? await upsertUserProfileFromAppwriteUser(user);
  const church = profile.churchId ? await prisma.church.findUnique({
    where: { id: profile.churchId },
    select: {
      id: true, name: true, website: true,
      addresses: {
        select: { city: true, state: true },
        orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }, { id: "asc" }],
        take: 1,
      },
    },
  }) : null;

  const membership = household?.membership;
  const serializedMembership = membership
    ? {
        id: membership.id,
        displayName: membership.displayName,
        appwriteUserId: membership.appwriteUserId,
        role: membership.role,
        joinedAt: membership.joinedAt,
        assignmentCapacity: membership.assignmentCapacity,
        assignmentCount: membership.assignmentCount,
        isChild: membership.isChild,
        birthdate: membership.birthdate,
        spaceId: membership.spaceId,
      }
    : null;

  return NextResponse.json({
    questions,
    profile: toPublicProfile(profile),
    church: church && {
      id: church.id, name: church.name, website: church.website,
      city: church.addresses[0]?.city ?? null, state: church.addresses[0]?.state ?? null,
    },
    space: household?.space ?? null,
    membership: serializedMembership,
  }, { headers: { "Cache-Control": "private, no-store" } });
}
