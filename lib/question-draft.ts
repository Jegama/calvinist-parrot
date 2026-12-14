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

export function questionDraftKey(userId?: string, guestScope?: string | null, chatId?: string) {
  if (!userId && !guestScope) return null;
  const actor = userId ? ["user", userId] : ["guest", guestScope];
  return prefix + JSON.stringify([...actor, chatId ?? null]);
}

export function readQuestionDraft(key: string): QuestionDraft {
  try {
    const value = window.sessionStorage.getItem(key);
    if (value) return questionDraft.parse(JSON.parse(value));
  } catch { /* Storage may be disabled or corrupt. */ }
  return { text: "" };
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
