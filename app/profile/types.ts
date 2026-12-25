import type { ChurchListItem } from "@/types/church";

export type ProfileChurch = Pick<ChurchListItem, "id" | "name" | "city" | "state" | "website">;

export type Question = {
  id: string;
  userId: string | null;
  question: string;
  reviewed_answer: string;
};

export type ProfileIdentity = {
  username: string | null;
  firstName: string | null;
  lastName: string | null;
};

export type ProfileStats = {
  answeredFamilyCount: number;
  answeredPersonalCount: number;
  lastPrayerAt?: string | null;
  denomination?: string | null;
};

export type ProfileOverviewResponse = {
  questions: Question[];
  profile: (ProfileStats & ProfileIdentity & { id: string; displayName: string; appwriteUserId: string }) | null;
  church: ProfileChurch | null;
  space: RawPrayerSpace;
  membership: RawMembershipInfo | null;
};

export type SpaceMember = {
  id: string;
  displayName: string;
  appwriteUserId: string | null;
  role: "OWNER" | "MEMBER";
  joinedAt: string;
  assignmentCapacity?: number;
  assignmentCount?: number;
  isChild?: boolean;
  birthdate?: string | null;
};

export type MembershipInfo = SpaceMember & {
  spaceId: string;
};

export type PrayerSpace = {
  id: string;
  spaceName: string;
  shareCode: string;
  members: SpaceMember[];
};

export type RawSpaceMember =
  | Partial<{
    id: string | number;
    displayName: string;
    appwriteUserId: string;
    role: string;
    joinedAt: string | Date;
    assignmentCapacity?: number;
    assignmentCount?: number;
    isChild?: boolean;
    birthdate?: string | Date | null;
  }>
  | null
  | undefined;

export type RawPrayerSpace =
  | Partial<{
    id: string | number;
    spaceName: string;
    shareCode: string;
    members: RawSpaceMember[];
  }>
  | null
  | undefined;

export type RawMembershipInfo = RawSpaceMember & { spaceId?: string | number };

export const toSpaceMember = (raw: RawSpaceMember): SpaceMember => ({
  id: String(raw?.id ?? ""),
  displayName: String(raw?.displayName ?? "Member"),
  appwriteUserId: raw?.appwriteUserId ? String(raw.appwriteUserId) : null,
  role: raw?.role === "OWNER" ? "OWNER" : "MEMBER",
  joinedAt: String(raw?.joinedAt ?? new Date().toISOString()),
  assignmentCapacity: typeof raw?.assignmentCapacity === "number" ? raw.assignmentCapacity : undefined,
  assignmentCount: typeof raw?.assignmentCount === "number" ? raw.assignmentCount : undefined,
  isChild: typeof raw?.isChild === "boolean" ? raw.isChild : undefined,
  birthdate: raw?.birthdate instanceof Date
    ? raw.birthdate.toISOString()
    : raw?.birthdate
      ? String(raw.birthdate)
      : null,
});

export const toPrayerSpace = (raw: RawPrayerSpace): PrayerSpace => ({
  id: String(raw?.id ?? ""),
  spaceName: String(raw?.spaceName ?? "Prayer Space"),
  shareCode: String(raw?.shareCode ?? ""),
  members: Array.isArray(raw?.members) ? raw.members.map(toSpaceMember) : [],
});

export const toMembershipInfo = (raw: RawMembershipInfo): MembershipInfo => ({
  ...toSpaceMember(raw),
  spaceId: String(raw?.spaceId ?? ""),
});
