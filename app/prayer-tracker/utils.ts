import { Family, Member, NewFamilyFormState, NewPersonalFormState } from "./types";
import { ARCHIVED_CATEGORY, DEFAULT_ADULT_CAPACITY, DEFAULT_CHILD_CAPACITY } from "./constants";

export const defaultCategories = ["Church Friends", "Neighbors", "Extended Family", "Missionaries", "Coworkers"];

export function isFamilyArchived(family: { archivedAt?: string | Date | null; categoryTag?: string | null }) {
  return Boolean(family.archivedAt) || family.categoryTag === ARCHIVED_CATEGORY;
}

export function filterFamiliesByName(families: Family[], query: string, categoryFilter = "") {
  const normalize = (name: string) => name.trim().replace(/\s+/g, " ").toLocaleLowerCase();
  const search = normalize(query);
  return families
    .filter((family) => {
      if (isFamilyArchived(family) !== (categoryFilter === ARCHIVED_CATEGORY)) return false;
      if (categoryFilter && categoryFilter !== ARCHIVED_CATEGORY && family.categoryTag !== categoryFilter) return false;
      return !search || [family.familyName, family.parents, ...(family.children ?? [])]
        .some(name => name && normalize(name).includes(search));
    })
    .sort((a, b) => a.familyName.localeCompare(b.familyName, undefined, { sensitivity: "base" }));
}

export function formatRelative(dateString?: string | null) {
  if (!dateString) return "Never";
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return "Never";
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

export function formatTimeSince(dateString?: string | null) {
  if (!dateString) return "Not yet";
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return "Not yet";

  // Compare calendar dates, not just time difference
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const prayerDate = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const diffMs = today.getTime() - prayerDate.getTime();
  const dayMs = 1000 * 60 * 60 * 24;
  const days = Math.round(diffMs / dayMs);

  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return `${days} days ago`;
}

export function determineNextMemberId(family: Family, members: Member[]): string | undefined {
  const eligible = members.filter((member) => {
    const capacity = member.assignmentCapacity ?? (member.isChild ? DEFAULT_CHILD_CAPACITY : DEFAULT_ADULT_CAPACITY);
    return capacity > 0;
  });
  if (!eligible.length) return undefined;
  if (eligible.length === 1) return eligible[0].id;
  const lastId = family.lastPrayedByMemberId;
  if (!lastId) return eligible[0].id;
  const next = eligible.find((member) => member.id !== lastId);
  return next?.id ?? eligible[0].id;
}

export function normalizeChildren(input: string) {
  return input
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
}

export async function readErrorMessage(response: Response, fallback?: string) {
  try {
    const data = await response.json();
    if (data && typeof data.error === "string" && data.error.trim().length) {
      return data.error.trim();
    }
  } catch {
    // ignore json parse issues
  }
  if (fallback) return fallback;
  if (response.status >= 500) return "Unexpected server error. Please try again.";
  return "Unable to process this request right now.";
}

// A custom category can itself be named "none", "all" or "__custom".
export function categoryOption(tag: string) {
  return `tag:${tag}`;
}

// A partner may remove the last active card in a category. Keep the selection
// visible only in the filter or draft using it, never in the restore choices.
export function withSelectedCategory(categories: string[], selected: string) {
  return selected && !categories.includes(selected) ? [...categories, selected] : categories;
}

export function resolveCategoryTag(categorySelect: string, customCategory: string): string {
  if (categorySelect === "__custom") return customCategory.trim();
  return categorySelect.startsWith("tag:") ? categorySelect.slice(4) : "";
}

/**
 * Validates family form data.
 * Returns error message string if invalid, null if valid.
 */
export function validateFamilyForm(form: NewFamilyFormState): string | null {
  const trimmedName = form.familyName.trim();
  if (!trimmedName) {
    return "Family name is required.";
  }

  const resolvedCategory = resolveCategoryTag(form.categorySelect, form.customCategory);
  if (form.categorySelect === "__custom" && !resolvedCategory) {
    return "Please provide a category name.";
  }
  if (form.categorySelect === "__custom" && resolvedCategory === ARCHIVED_CATEGORY) return "Choose a category other than Archived.";

  return null;
}

/**
 * Validates request form data.
 * Returns error message string if invalid, null if valid.
 */
export function validatePersonalForm(form: NewPersonalFormState): string | null {
  const requestText = form.text.trim();
  if (!requestText) {
    return "Please enter a prayer request.";
  }
  return null;
}

/**
 * Converts a date input value (YYYY-MM-DD) to ISO string.
 * Returns null if empty or invalid.
 */
export function dateInputToIso(dateValue: string): string | null {
  const trimmed = dateValue.trim();
  if (!trimmed) return null;

  const parsed = new Date(`${trimmed}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return null;

  return parsed.toISOString();
}

/**
 * Converts an ISO date string to date input format (YYYY-MM-DD).
 * Returns empty string if invalid or missing.
 */
export function isoToDateInput(isoString?: string | null): string {
  if (!isoString) return "";

  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) return "";

  return new Date(parsed.getTime() - parsed.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

/**
 * Generic API error handler that extracts error messages and provides fallback.
 */
export async function handleApiError(response: Response, fallbackMessage: string): Promise<string> {
  const message = await readErrorMessage(response);
  return message || fallbackMessage;
}

/**
 * Builds the payload for creating a new family.
 */
export function buildFamilyPayload(
  form: NewFamilyFormState
): {
  familyName: string;
  parents: string;
  children: string[];
  categoryTag?: string;
} {
  const resolvedCategory = resolveCategoryTag(form.categorySelect, form.customCategory);

  return {
    familyName: form.familyName.trim(),
    parents: form.parents.trim(),
    children: normalizeChildren(form.children),
    categoryTag: resolvedCategory || undefined,
  };
}

/**
 * Builds the payload for creating a new request (household or family-specific).
 */
export function buildPersonalRequestPayload(
  form: NewPersonalFormState
): {
  requestText: string;
  notes?: string;
  linkedToFamily: string;
} {
  return {
    requestText: form.text.trim(),
    notes: form.notes.trim() || undefined,
    linkedToFamily: form.linkedToFamily,
  };
}

/**
 * Resets family form state, optionally preserving the category.
 */
export function resetFamilyForm(preserveCategory?: string): NewFamilyFormState {
  return {
    familyName: "",
    parents: "",
    children: "",
    categorySelect: preserveCategory ? categoryOption(preserveCategory) : "none",
    customCategory: "",
  };
}

/**
 * Resets request form state.
 */
export function resetPersonalForm(): NewPersonalFormState {
  return {
    text: "",
    notes: "",
    linkedToFamily: "household",
  };
}
