import { z } from "zod";

import type { ChatMessageRecord } from "@/lib/chat-turns";

const prefix = "parrot:question:";
export const chatLogoutKey = "parrot:chat-logout";
export const chatLogoutCookie = "parrot_chat_logout";
export const chatLogoutMaxAge = 365 * 24 * 60 * 60;

// This random marker carries no identity or credentials. A normal session
// cookie still determines all access. Web Storage can be full at sign-out.
export function currentChatLogout() {
  if (typeof window === "undefined") return null;
  try {
    const prefix = chatLogoutCookie + "=";
    const value = document.cookie.split(/;\s*/).find(entry => entry.startsWith(prefix))?.slice(prefix.length);
    if (value) return value;
  } catch { /* Fall back to the cross-tab storage signal. */ }
  try { return window.localStorage.getItem(chatLogoutKey); } catch { return null; }
}

export function publishChatLogout(previous: string | null) {
  const current = currentChatLogout();
  const marker = current && current !== previous ? current : crypto.randomUUID();
  if (marker !== current) {
    // The server may have signed out successfully but lost the response.
    try {
      document.cookie = `${chatLogoutCookie}=${marker}; Path=/; Max-Age=${chatLogoutMaxAge}; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
    } catch { /* Storage notifications can still reach other tabs. */ }
  }
  try { window.localStorage.setItem(chatLogoutKey, marker); } catch {
    try {
      const channel = new window.BroadcastChannel(chatLogoutKey);
      channel.postMessage(marker);
      channel.close();
    } catch { /* Other tabs also check the cookie when they regain focus. */ }
  }
  return marker;
}

const questionDraft = z.object({
  text: z.string(),
  editedWhileSending: z.boolean().optional(),
  attempt: z.object({
    requestId: z.uuid(),
    // A new chat supplies its chat ID. A follow-up supplies its message ID.
    clientId: z.uuid(),
    text: z.string(),
  }).optional(),
});

export type QuestionDraft = z.infer<typeof questionDraft>;
export type QuestionAttempt = NonNullable<QuestionDraft["attempt"]>;

// A stale tab must not create a chat in another session. This precondition
// is independent of the history lookup, so account users can still start
// chats if the sidebar fails. Only the server's cookies establish ownership.
export async function accountDraftScope(account: string) {
  const input = new TextEncoder().encode("account-draft:" + account);
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", input));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

function draftPrefix(logout: string | null) {
  return logout ? `${prefix}${logout}:` : prefix;
}

export function questionDraftKey(userId?: string, guestScope?: string | null, chatId?: string, logout: string | null = null) {
  if (!userId && !guestScope) return null;
  const actor = userId ? ["user", userId] : ["guest", guestScope];
  return draftPrefix(logout) + JSON.stringify([...actor, chatId ?? null]);
}

export function readQuestionDraft(key: string): QuestionDraft | undefined {
  try {
    const value = window.sessionStorage.getItem(key);
    return value === null ? { text: "" } : questionDraft.parse(JSON.parse(value));
  } catch {
    // Distinguish a failed read from a draft cleared in a newer document.
    return undefined;
  }
}

export function writeQuestionDraft(key: string | null, draft: QuestionDraft) {
  if (!key) return false;
  try {
    if (draft.text || draft.attempt) window.sessionStorage.setItem(key, JSON.stringify(draft));
    else window.sessionStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function clearQuestionDrafts(keepLogout: string | null = null) {
  try {
    for (const key of Object.keys(window.sessionStorage)) {
      if (key.startsWith(prefix) && !(keepLogout && key.startsWith(draftPrefix(keepLogout)))) {
        window.sessionStorage.removeItem(key);
      }
    }
  } catch { /* Keep sign-out working with storage disabled. */ }
}

export function savedQuestion(messages: ChatMessageRecord[], attempt: QuestionAttempt) {
  return messages.find(row => row.sender === "user" &&
    row.requestId === attempt.requestId && row.content === attempt.text.trim());
}

// A second tab may have continued this chat while the first was offline.
// The model receives the entire history, so never trigger a reply out of order.
export function canAutoSend(messages: ChatMessageRecord[], user: ChatMessageRecord) {
  return Boolean(user.requestId) &&
    messages.findLast(row => row.sender === "user")?.id === user.id &&
    !messages.some(row => row.requestId === user.requestId &&
      ["parrot", "system_error", "system_stopped"].includes(row.sender));
}
