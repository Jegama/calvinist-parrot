import { z } from "zod";

import type { ChatMessageRecord } from "@/lib/chat-turns";

const prefix = "parrot:question:";
export const chatLogoutKey = "parrot:chat-logout";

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

export function questionDraftKey(userId?: string, guestScope?: string | null, chatId?: string) {
  if (!userId && !guestScope) return null;
  const actor = userId ? ["user", userId] : ["guest", guestScope];
  return prefix + JSON.stringify([...actor, chatId ?? null]);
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

export function clearQuestionDrafts() {
  try {
    for (const key of Object.keys(window.sessionStorage)) {
      if (key.startsWith(prefix)) window.sessionStorage.removeItem(key);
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
