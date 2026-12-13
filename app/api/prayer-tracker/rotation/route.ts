import { v5 as uuidv5 } from "uuid";
import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireAuthenticatedUser } from "@/lib/auth";
import { getHouseholdFirstNames, withPrayerAttribution, withHouseholdName } from "@/lib/householdService";
import { suggestRotation } from "./suggestions";

export async function GET(request: Request) {
  void request;
  const { userId, errorResponse } = await requireAuthenticatedUser();
  if (errorResponse || !userId) return errorResponse ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const membership = await prisma.prayerMember.findFirst({ where: { appwriteUserId: userId } });
  if (!membership) return NextResponse.json({ error: "No family space found" }, { status: 404 });

  const { members, families, personal, assignments, startOfToday } = await prisma.$transaction(tx => suggestRotation(tx, membership.spaceId));
  // The same suggested rotation can be prepared repeatedly by a household.
  const flowId = uuidv5(JSON.stringify([
    "prayer-rotation", membership.spaceId, startOfToday.getTime(),
    families.map(family => [family.id, assignments[family.id] ?? null]),
    personal.map(item => item.id).sort(),
  ]), uuidv5.URL);
  const names = await getHouseholdFirstNames(membership.spaceId);
  return NextResponse.json({
    families: families.map(family => withPrayerAttribution(family, names)),
    personal,
    members: members.map(member => withHouseholdName(member, names)),
    assignments,
    flowId,
  });
}
