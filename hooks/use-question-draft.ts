"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { QUESTION_MAX_LENGTH } from "@/lib/chat-text";

import {
  readQuestionDraft,
  writeQuestionDraft,
  type QuestionAttempt,
  type QuestionDraft,
} from "@/lib/question-draft";

type Status = "idle" | "sending" | "checking" | "unknown" | "missing";

// The page is keyed by actor and conversation. Restore only after the server
// establishes which guest (and, for a follow-up, which transcript) we own.
export function useQuestionDraft(suspended: boolean) {
  const key = useRef<string | null>(null);
  const [draft, setDraft] = useState<QuestionDraft>({ text: "" });
  const current = useRef(draft);
  const [status, setStatus] = useState<Status>("idle");
  const [storageFailed, setStorageFailed] = useState(false);
  const reread = useRef(false);
  useEffect(() => {
    // A newer document in this tab may have edited or cleared the draft.
    // Prefer our live copy when the most recent edit could not be stored.
    if (suspended) reread.current = !storageFailed;
  }, [storageFailed, suspended]);

  const save = useCallback((next: QuestionDraft) => {
    current.current = next;
    setDraft(next);
    setStorageFailed(!writeQuestionDraft(key.current, next) && Boolean(next.text || next.attempt));
  }, []);

  const restore = useCallback((scope: string | null) => {
    if (scope !== key.current || reread.current) {
      reread.current = false;
      const stored = scope ? readQuestionDraft(scope) : undefined;
      if (!stored && scope === key.current) return current.current.attempt;
      key.current = scope;
      current.current = stored ?? { text: "" };
      setDraft(current.current);
      setStorageFailed(false);
      setStatus("idle");
    }
    return current.current.attempt;
  }, []);

  const edit = (text: string) => {
    // Editing is allowed before acknowledgement. Retain the original send
    // until its outcome is known, even if the user starts a different draft.
    const { attempt, editedWhileSending } = current.current;
    if (status === "missing" && !text && !editedWhileSending) {
      save({ text });
      setStatus("idle");
      return;
    }
    save({
      text, attempt,
      editedWhileSending: Boolean(attempt && text !== attempt.text &&
        (status !== "missing" || editedWhileSending)),
    });
  };

  const begin = useCallback(() => {
    const { attempt, text } = current.current;
    if (!text.trim() || text.trim().length > QUESTION_MAX_LENGTH || status === "checking" || status === "unknown") return;
    const next = attempt && attempt.text.trim() === text.trim()
      ? { ...attempt, text }
      : { requestId: crypto.randomUUID(), clientId: crypto.randomUUID(), text };
    save({ text, attempt: next });
    setStatus("sending");
    return next;
  }, [save, status]);

  const settle = useCallback((attempt: QuestionAttempt, outcome: "saved" | "unknown" | "missing") => {
    if (current.current.attempt !== attempt) return;
    const text = current.current.text;
    if (outcome === "saved") {
      save({ text: text === attempt.text ? "" : text });
      setStatus("idle");
    } else {
      setStatus(outcome);
    }
  }, [save]);

  const retrySend = status === "missing" && draft.attempt?.text.trim() === draft.text.trim();
  const tooLong = draft.text.trim().length > QUESTION_MAX_LENGTH;
  const error = status === "unknown" ? "We couldn’t check whether your question was saved."
    : status === "checking" ? "Checking whether your question was saved…"
    : tooLong ? `Shorten your question to ${QUESTION_MAX_LENGTH.toLocaleString("en-US")} characters or fewer.`
    : retrySend ? "Your question wasn’t sent. Your draft is still here." : "";
  const warning = storageFailed ? "Keep this tab open. Your draft can’t be recovered after a reload." : "";

  return {
    begin, restore, settle, setStatus, status, attempt: draft.attempt,
    composer: {
      value: draft.text, onChange: edit,
      error: [error, warning].filter(Boolean).join(" "),
      tooLong, retrySend,
      earlierQuestion: status === "missing" && draft.editedWhileSending ? draft.attempt?.text : undefined,
      isSubmitting: status === "sending" || status === "checking",
    },
  };
}
