"use client";

import { Activity, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { useAuth } from "@/hooks/use-auth";
import { useChatSession } from "@/hooks/use-chat-list";
import { ChatSessionCheck } from "@/components/chat/chat-session-check";
import { confirmJournalNavigation, journalAtRisk, sessionChanged, subscribeJournalDraft } from "@/lib/journal-draft";

export function JournalSession({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const { suspended, reverify, retrySession } = useChatSession();
  const [hidden, setHidden] = useState(false);
  const [entered, setEntered] = useState(false);
  const checking = hidden || suspended || loading;
  if (!entered && !checking) setEntered(true);

  useEffect(() => {
    // Another tab can replace the account without first signing out.
    const check = () => { void reverify(); };
    let masked = false;
    const hide = () => {
      masked = true;
      flushSync(() => setHidden(true));
    };
    const show = () => {
      if (!masked || document.hidden) return;
      masked = false;
      check();
      setHidden(false);
    };
    const onVisibility = () => document.hidden ? hide() : show();
    window.addEventListener("blur", hide);
    window.addEventListener("focus", show);
    window.addEventListener(sessionChanged, check);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("blur", hide);
      window.removeEventListener("focus", show);
      window.removeEventListener(sessionChanged, check);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [reverify]);

  const atRisk = useSyncExternalStore(subscribeJournalDraft, journalAtRisk, () => false);
  useEffect(() => {
    if (!atRisk) return;
    const navigate = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest("a[href]") && !confirmJournalNavigation()) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    document.addEventListener("click", navigate, true);
    return () => {
      document.removeEventListener("click", navigate, true);
    };
  }, [atRisk]);

  // Activity hides the page and its dialog portals without losing unsaved
  // review notes or the selected child. A changed account gets a fresh tree.
  return (
    <>
      {checking && <ChatSessionCheck retry={retrySession} />}
      {entered && <Activity key={user?.$id} mode={checking ? "hidden" : "visible"}>{children}</Activity>}
    </>
  );
}
