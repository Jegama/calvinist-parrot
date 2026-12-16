import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { requireAuthenticatedUser } from "@/lib/auth";
import { getMembershipForUser } from "@/lib/householdService";
import { changeSession, sessionKey } from "../session-store";

export async function POST(request: Request) {
  const { userId, errorResponse } = await requireAuthenticatedUser();
  if (errorResponse || !userId) return errorResponse ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const member = await getMembershipForUser(userId);
  if (!member) return NextResponse.json({ error: "No household found." }, { status: 404 });
  const input = sessionKey.safeParse(await request.json().catch(() => null));
  if (!input.success) {
    return NextResponse.json({ error: "Refresh the tracker to use your shared session." }, { status: 409 });
  }
  const { rotationId, spaceId } = input.data;
  const participants: string[] = [];
  return changeSession(member, input.data, async (tx, plan) => {
    if (!plan) return false;
    const now = new Date();
    const members = await tx.prayerMember.findMany({
      where: { spaceId }, select: { id: true, appwriteUserId: true },
    });
    const counts = new Map<string, number>();
    let familyCount = 0;
    let requestCount = 0;
    for (const family of plan.families) {
      const { memberId } = family;
      if (!members.some(m => m.id === memberId)) continue;
      const updated = await tx.prayerFamily.updateMany({
        where: { id: family.id, spaceId, archivedAt: null },
        data: { lastPrayedAt: now, lastPrayedByMemberId: memberId },
      });
      if (!updated.count) continue;
      familyCount++;
      counts.set(memberId, (counts.get(memberId) ?? 0) + 1);
      const requests = await tx.prayerFamilyRequest.updateMany({
        where: { familyId: family.id, status: "ACTIVE", id: { in: family.requestIds } },
        data: { lastPrayedAt: now, reopenReceipt: Prisma.DbNull },
      });
      requestCount += requests.count;
    }
    const personal = await tx.prayerPersonalRequest.updateMany({
      where: { spaceId, status: "ACTIVE", id: { in: plan.personal.filter(p => p.selected).map(p => p.id) } },
      data: { lastPrayedAt: now, reopenReceipt: Prisma.DbNull },
    });
    requestCount += personal.count;
    if (!familyCount && !requestCount) {
      return NextResponse.json({ error: "Choose a family or request to record." }, { status: 400 });
    }

    for (const { id, appwriteUserId } of members) {
      const count = counts.get(id);
      if (!count) continue;
      await tx.prayerMember.update({ where: { id, spaceId }, data: { assignmentCount: { increment: count } } });
      if (appwriteUserId && appwriteUserId !== userId) participants.push(appwriteUserId);
    }
    await tx.prayerRotation.delete({ where: { id: rotationId, spaceId } });
    await tx.prayerLog.create({
      data: { rotationId, spaceId, confirmedById: member.memberId, confirmedAt: now, familyCount, requestCount },
    });
    await tx.analyticsEngagementEvent.createMany({
      data: [{ feature: "prayer", step: "rotation_confirmed", channel: "web", flowId: rotationId }],
      skipDuplicates: true,
    });
    return true;
  }, async (tx, now) => {
    await tx.userProfile.updateMany({
      where: { appwriteUserId: userId }, data: { lastPrayerAt: now, lastSeenAt: now },
    });
    if (participants.length) {
      await tx.userProfile.updateMany({
        where: { appwriteUserId: { in: participants } }, data: { lastPrayerAt: now },
      });
    }
  });
}
