import { v5 } from "uuid";

// Preserve the original identity when a household edits or moves the saved prayer.
export function suggestionKey(entryId: string, title: string, notes?: string | null, scripture?: string | null, subject?: string | null) {
  return v5(JSON.stringify([entryId, title, notes || null, scripture || null, subject || null]), v5.URL);
}
