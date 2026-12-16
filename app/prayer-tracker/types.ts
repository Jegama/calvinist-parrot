import { Models } from "appwrite";

export type AppwriteUser = Models.User<Models.Preferences>;

export type Member = {
  id: string;
  displayName: string;
  role: string;
  appwriteUserId?: string | null;
  assignmentCapacity?: number;
  assignmentCount?: number;
  isChild?: boolean;
  birthdate?: string | null; // ISO date string for age calculation
};

export type Family = {
  id: string;
  familyName: string;
  parents: string;
  children: string[];
  categoryTag?: string | null;
  lastPrayedAt?: string | null;
  lastPrayedByMemberId?: string | null;
  lastPrayedBy?: { id: string; displayName: string } | null;
  createdAt?: string;
  archivedAt?: string | null;
  _count?: { requests: number };
  requests?: FamilyRequest[]; // Family-specific prayer requests (from rotation API)
};

export type PersonalRequest = {
  id: string;
  requestText: string;
  notes?: string | null;
  linkedScripture?: string | null;
  lastPrayedAt?: string | null;
  dateAdded?: string;
  status?: "ACTIVE" | "ANSWERED" | "ARCHIVED";
  answeredAt?: string | null;
  // Phase 4: Cross-linking fields
  linkedJournalEntryId?: string | null;
  subjectMemberId?: string | null;
  linkedEntryType?: "PERSONAL" | "DISCIPLESHIP" | null; // For badge display
};

export type FamilyRequest = {
  id: string;
  familyId: string;
  requestText: string;
  notes?: string | null;
  linkedScripture?: string | null;
  lastPrayedAt?: string | null;
  dateAdded?: string;
  status?: "ACTIVE" | "ANSWERED" | "ARCHIVED";
  answeredAt?: string | null;
  // Phase 4: Cross-linking field
  linkedJournalEntryId?: string | null;
  linkedEntryType?: "PERSONAL" | "DISCIPLESHIP" | null; // For badge display
};

// Unified request type that can be either household or family-specific
export type UnifiedRequest = {
  suggestionKey?: string | null;
  dateUpdated?: string;
  reopenId?: string | null;
  id: string;
  requestText: string;
  notes?: string | null;
  linkedScripture?: string | null;
  lastPrayedAt?: string | null;
  dateAdded?: string;
  status?: "ACTIVE" | "ANSWERED" | "ARCHIVED";
  answeredAt?: string | null;
  // Discriminator: if familyId is null, it's a household request (prayerPersonalRequest)
  // if familyId is set, it's a family-specific request (prayerFamilyRequest)
  familyId?: string | null;
  familyName?: string | null; // For display purposes
  // Phase 4: Cross-linking fields (privacy-aware: only included if user is author)
  linkedJournalEntryId?: string | null;
  linkedEntryType?: "PERSONAL" | "DISCIPLESHIP" | null;
  subjectMemberId?: string | null;
};

export type Rotation = {
  flowId?: string;
  families: Family[];
  personal: PersonalRequest[];
  assignments?: Record<string, string>;
};

export type NewFamilyFormState = {
  familyName: string;
  parents: string;
  children: string;
  categorySelect: string;
  customCategory: string;
};

export type FamilySheetState = NewFamilyFormState & {
  id: string;
  lastPrayedAt: string;
  archivedAt: string | null;
  archived?: boolean;
  restoreCategory?: string | null;
};

export type NewPersonalFormState = {
  text: string;
  notes: string;
  linkedToFamily: string; // "household" or a familyId
};

export type PersonalSheetState = {
  id: string;
  requestText: string;
  notes: string;
  status: "ACTIVE" | "ANSWERED" | "ARCHIVED";
  linkedToFamily: string; // "household" or a familyId
  originalLinkedToFamily?: string; // Track original value to detect changes
  lastPrayedAt: string;
};

// Persist choices only. The current household lists supply names, prayer text and status.
export type PrayerPlan = {
  families: { id: string; memberId: string; requestIds: string[] }[];
  personal: { id: string; selected: boolean }[];
};

export type PrayerReceipt = {
  rotationId: string;
  confirmedAt: string;
  confirmedById: string;
  familyCount: number;
  requestCount: number;
};

export type PrayerSession = {
  spaceId: string;
  version: string;
  rotation: { id: string; startedById: string; createdAt: string; plan: PrayerPlan } | null;
  receipt: PrayerReceipt | null;
};
