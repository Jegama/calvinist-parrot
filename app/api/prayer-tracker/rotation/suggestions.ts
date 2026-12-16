import type { Prisma } from "@prisma/client";
import {
  DEFAULT_ADULT_CAPACITY,
  DEFAULT_CHILD_CAPACITY,
  MIN_FAMILY_LIMIT,
  MAX_PERSONAL_REQUESTS_PER_ROTATION,
} from "@/app/prayer-tracker/constants";
import { assignFamilies } from "./assign-families";

export async function suggestRotation(db: Prisma.TransactionClient, spaceId: string) {
  const members = await db.prayerMember.findMany({
    where: { spaceId },
    orderBy: [{ joinedAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      displayName: true,
      appwriteUserId: true,
      role: true,
      assignmentCapacity: true,
      assignmentCount: true,
      isChild: true,
      birthdate: true,
    },
  });
  const capacities = members.map((member) => ({
    id: member.id,
    capacity: Math.max(
      0,
      member.assignmentCapacity ?? (member.isChild ? DEFAULT_CHILD_CAPACITY : DEFAULT_ADULT_CAPACITY),
    ),
  }));
  const totalCapacity = capacities.reduce((sum, member) => sum + member.capacity, 0);
  const familyLimit = Math.max(MIN_FAMILY_LIMIT, totalCapacity || members.length * DEFAULT_ADULT_CAPACITY);

  const families = await db.prayerFamily.findMany({
    where: { spaceId, archivedAt: null },
    include: {
      lastPrayedBy: {
        select: { id: true, displayName: true },
      },
      requests: {
        where: { status: "ACTIVE" },
        omit: { linkedJournalEntryId: true, suggestionKey: true, reopenReceipt: true },
        orderBy: [{ lastPrayedAt: { sort: "asc", nulls: "first" } }, { dateAdded: "asc" }],
      },
    },
    orderBy: [{ lastPrayedAt: { sort: "asc", nulls: "first" } }, { createdAt: "asc" }, { id: "asc" }],
    take: familyLimit,
  });

  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const endOfToday = new Date();
  endOfToday.setHours(23, 59, 59, 999);

  const todaysPersonal = await db.prayerPersonalRequest.findMany({
    omit: { linkedJournalEntryId: true, suggestionKey: true, reopenReceipt: true },
    where: {
      spaceId,
      status: "ACTIVE",
      dateAdded: {
        gte: startOfToday,
        lte: endOfToday,
      },
    },
    orderBy: [{ dateAdded: "asc" }],
  });

  const excludeIds = todaysPersonal.map((item) => item.id);
  const extraPersonal = await db.prayerPersonalRequest.findMany({
    omit: { linkedJournalEntryId: true, suggestionKey: true, reopenReceipt: true },
    where: {
      spaceId,
      status: "ACTIVE",
      NOT: excludeIds.length ? { id: { in: excludeIds } } : undefined,
    },
    orderBy: [{ lastPrayedAt: { sort: "asc", nulls: "first" } }, { dateUpdated: "asc" }],
    take: MAX_PERSONAL_REQUESTS_PER_ROTATION,
  });

  type PersonalItem = (typeof todaysPersonal)[number];
  const combinedPersonalMap = new Map<string, PersonalItem>();
  todaysPersonal.forEach((item) => combinedPersonalMap.set(item.id, item));
  extraPersonal.forEach((item) => {
    if (!combinedPersonalMap.has(item.id)) combinedPersonalMap.set(item.id, item);
  });
  let personal = Array.from(combinedPersonalMap.values());
  if (personal.length > MAX_PERSONAL_REQUESTS_PER_ROTATION) {
    personal = personal.slice(0, MAX_PERSONAL_REQUESTS_PER_ROTATION);
  }

  const assignments = assignFamilies(families, capacities);
  return { members, families, personal, assignments, startOfToday };
}
