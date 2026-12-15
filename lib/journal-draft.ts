import { accountDraftScope } from "@/lib/question-draft";

const prefix = "parrot:journal:";
const changed = "parrot-journal-change";

export type JournalScope = {
  userId: string;
  kind: "personal" | "log" | "annual" | "monthly";
  memberId?: string;
  period?: string | number;
};

export function journalScope({ userId, kind, memberId, period }: JournalScope, generation: string | null) {
  return prefix + (generation ?? "") + ":" + JSON.stringify([userId, kind, memberId, period]) + ":";
}

export async function journalHeaders(account: string) {
  return {
    "Content-Type": "application/json",
    "x-parrot-draft-scope": await accountDraftScope(account),
  };
}

// A failed write must outlive the dialog, child tab or route that made it.
// Remember the superseded value so a later Back never hides a newer edit.
const memory = new Map<string, { value: string | null; previous: string | null | undefined }>();

function read(key: string) {
  try { return window.sessionStorage.getItem(key); } catch { return undefined; }
}

function keys() {
  try { return Object.keys(window.sessionStorage); } catch { return []; }
}

export function readJournalDraft(scope: string, valid?: (value: string, key: string) => boolean) {
  for (const key of new Set([...memory.keys(), ...keys()])) {
    if (!key.startsWith(scope)) continue;
    const pending = memory.get(key);
    const stored = read(key);
    const value = pending && (stored === undefined || pending.previous === undefined || pending.previous === stored)
      ? pending.value : stored;
    if (value && (!valid || valid(value, key))) return value;
  }
  return null;
}

export function writeJournalDraft(key: string, value: string | null) {
  try {
    if (value === null) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, value);
    if (value === null) memory.delete(key);
    else memory.set(key, { value, previous: value });
  } catch {
    memory.set(key, { value, previous: read(key) });
  }
  window.dispatchEvent(new Event(changed));
}

export function subscribeJournalDraft(listener: () => void) {
  window.addEventListener(changed, listener);
  return () => window.removeEventListener(changed, listener);
}

export function onlyInMemory(key: string) {
  const item = memory.get(key);
  return !!item?.value && (item.previous !== item.value || read(key) === undefined);
}

export function journalAtRisk() {
  return Array.from(memory.keys()).some(onlyInMemory);
}

export function confirmJournalNavigation() {
  return !journalAtRisk() || window.confirm("We couldn’t save this draft. Keep this page open. Leave anyway?");
}

export function clearJournalDrafts(keepGeneration: string | null) {
  for (const key of new Set([...memory.keys(), ...keys()])) {
    if (!key.startsWith(prefix) || (keepGeneration && key.startsWith(prefix + keepGeneration + ":"))) continue;
    memory.delete(key);
    try { window.sessionStorage.removeItem(key); } catch { /* Sign-out still retires the entire generation. */ }
  }
}

export const sessionChanged = "parrot-journal-session-changed";

export function verifyJournalResponse(response: Response) {
  if (response.status === 412 || response.status === 401) window.dispatchEvent(new Event(sessionChanged));
  return response;
}
