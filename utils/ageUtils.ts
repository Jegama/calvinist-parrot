// utils/ageUtils.ts
// Age calculation utilities for Kids Discipleship and member display.
// Based on Dr. Gifford's Four Elements of Discipleship framework.

import { z } from "zod";

export type AgeBracket =
  | "INFANT_TODDLER" // 0-3 years
  | "EARLY_CHILDHOOD" // 3-6 years
  | "MIDDLE_CHILDHOOD" // 7-12 years
  | "ADOLESCENCE"; // 13-17 years

export const AGE_BRACKET_CONFIG: Record<
  AgeBracket,
  { min: number; max: number; label: string; description: string }
> = {
  INFANT_TODDLER: {
    min: 0,
    max: 3,
    label: "Infant/Toddler",
    description:
      "Input years. Heavy parental initiative, low child self-control. Focus on authority, atmosphere, simple habits, and immediate, simple responses.",
  },
  EARLY_CHILDHOOD: {
    min: 4,
    max: 6,
    label: "Early Childhood",
    description:
      "Training years. Establish first-time obedience, clear meaning of 'no', simple explanations, basic social and responsibility skills.",
  },
  MIDDLE_CHILDHOOD: {
    min: 7,
    max: 12,
    label: "Middle Childhood",
    description:
      "Discipleship prime. Invest heavily in heart conversations, character formation, growing independence, and age-appropriate competencies.",
  },
  ADOLESCENCE: {
    min: 13,
    max: 17,
    label: "Adolescence",
    description:
      "Coaching and transition. Prepare for adulthood with increasing autonomy, partnership, and deeper conversations about wisdom, faith, and responsibility.",
  },
};

/**
 * New birthdays use UTC midnight. Older pickers saved local midnight as a UTC
 * instant, without a zone. Recover the nearest midnight without changing the
 * stored value. For ambiguous offsets (10:00–12:00 UTC), keep the UTC day.
 */
export function birthdateAtUtcMidnight(value: string | Date): Date {
  const date = new Date(value);
  const instant = date.getTime();
  date.setUTCHours(0, 0, 0, 0);
  if (instant - date.getTime() > 12 * 60 * 60 * 1000) {
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return date;
}

/**
 * Calculate age from birthdate.
 * Returns years and months since birth.
 */
export function calculateAge(birthdate: string | Date): {
  years: number;
  months: number;
} {
  const birth = birthdateAtUtcMidnight(birthdate);
  // Use the same UTC day as the date pickers and the server validation.
  const now = new Date();

  let years = now.getUTCFullYear() - birth.getUTCFullYear();
  let months = now.getUTCMonth() - birth.getUTCMonth();

  if (months < 0 || (months === 0 && now.getUTCDate() < birth.getUTCDate())) {
    years--;
    months += 12;
  }
  if (now.getUTCDate() < birth.getUTCDate()) {
    months--;
    if (months < 0) months += 12;
  }

  return { years: Math.max(0, years), months: Math.max(0, months) };
}

/**
 * Get age bracket for a birthdate. Returns null if age >= 18 or invalid.
 */
export function getAgeBracket(birthdate: string | Date): AgeBracket | null {
  const { years } = calculateAge(birthdate);

  if (years < 0 || years >= 18) return null;
  if (years <= 3) return "INFANT_TODDLER";
  if (years <= 6) return "EARLY_CHILDHOOD";
  if (years <= 12) return "MIDDLE_CHILDHOOD";
  return "ADOLESCENCE";
}

/**
 * Format age for display (e.g., "Newborn", "7 months", "2 years", "2 years 3 months").
 */
export function formatAge(birthdate: string | Date): string {
  const { years, months } = calculateAge(birthdate);

  if (years === 0 && months === 0) {
    return "Newborn";
  }
  if (years === 0) {
    return months === 1 ? "1 month" : `${months} months`;
  }
  if (months === 0) {
    return years === 1 ? "1 year" : `${years} years`;
  }
  const yearStr = years === 1 ? "1 year" : `${years} years`;
  const monthStr = months === 1 ? "1 month" : `${months} months`;
  return `${yearStr} ${monthStr}`;
}

/**
 * Get bracket label for display (e.g., "Infant/Toddler").
 */
export function getBracketLabel(bracket: AgeBracket): string {
  return AGE_BRACKET_CONFIG[bracket].label;
}

/**
 * Get bracket description for tooltips or expanded views.
 */
export function getBracketDescription(bracket: AgeBracket): string {
  return AGE_BRACKET_CONFIG[bracket].description;
}

/**
 * Check if a birthdate is valid for age calculation.
 */
export function isValidBirthdate(birthdate: string | Date): boolean {
  return birthdateAtUtcMidnight(birthdate) <= new Date();
}

const calendarDate = z.iso.date();
const legacyTimestamp = z.iso.datetime({ offset: true, local: true });

/** Accept calendar days and previously supported ISO timestamps from older clients. */
export function parseBirthdate(birthdate: string): Date | null {
  if (!calendarDate.safeParse(birthdate).success && !legacyTimestamp.safeParse(birthdate).success) {
    return null;
  }

  // With an explicit offset, the sender's calendar date is still available.
  const date = birthdate.endsWith("Z")
    ? birthdateAtUtcMidnight(birthdate)
    : new Date(birthdate.slice(0, 10));
  return date <= new Date() ? date : null;
}
