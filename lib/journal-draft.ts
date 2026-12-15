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

// Each new draft has a random, device-only ID. Derive a UUIDv8 for
// each submitted revision so Undo and reload can reproduce the same
// request ID without keeping a second copy of the private text.
export async function journalRevisionId(draftId: string, fields: object) {
  const bytes = new TextEncoder().encode(JSON.stringify([draftId, fields]));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  hash[6] = (hash[6] & 0x0f) | 0x80;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = Array.from(hash.slice(0, 16), byte => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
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

// Discover period keys only for this writer, child and form. The editor
// still validates the individual record and fields before showing a draft.
export function journalPeriods(scope: JournalScope, generation: string | null) {
  const periods = new Set<string>();
  const start = prefix + (generation ?? "") + ":";
  for (const key of new Set([...memory.keys(), ...keys()])) {
    if (!key.startsWith(start)) continue;
    try {
      const period = JSON.parse(key.slice(start.length, key.lastIndexOf(":")))[3];
      if (scope.kind === "annual" ? !Number.isInteger(period)
        : typeof period !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) continue;
      const target = journalScope({ ...scope, period }, generation);
      if (key.startsWith(target) && readJournalDraft(target)) periods.add(String(period));
    } catch { /* Ignore incomplete or malformed storage keys. */ }
  }
  return [...periods].sort().reverse();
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
