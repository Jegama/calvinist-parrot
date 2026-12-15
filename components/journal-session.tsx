"use client";

import { Activity, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { useAuth } from "@/hooks/use-auth";
import { useChatSession } from "@/hooks/use-chat-list";
import { ChatSessionCheck } from "@/components/chat/chat-session-check";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  confirmJournalNavigation, journalAtRisk, journalRemovalPending, retryJournalRemoval,
  sessionChanged, subscribeJournalDraft,
} from "@/lib/journal-draft";

// On mobile, saving opens a modal that hides the page banner.
export function JournalRemovalWarning({ inline = false }: { inline?: boolean }) {
  const { user, draftGeneration = null } = useAuth();
  const pending = useSyncExternalStore(subscribeJournalDraft,
    () => !!user && journalRemovalPending(user.$id, draftGeneration), () => false);
  if (!user || !pending) return null;
  return (
    <aside role="alert" className={cn(
      "mx-auto flex max-w-3xl flex-wrap items-center gap-3 rounded-lg border bg-card p-3 text-sm shadow",
      !inline && "sticky top-[var(--app-header-height)] z-40",
    )}>
      <p className="min-w-48 flex-1">We couldn’t finish removing a journal draft from this device. It may reappear if you reload.</p>
      <Button variant="outline" onClick={() => retryJournalRemoval(user.$id, draftGeneration)}>Retry removal</Button>
    </aside>
  );
}

export function JournalSession({ children }: { children: ReactNode }) {
  const { user, loading, draftGeneration = null } = useAuth();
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

  const writer = user?.$id;
  const atRisk = useSyncExternalStore(subscribeJournalDraft,
    () => !!writer && journalAtRisk(writer, draftGeneration), () => false);
  useEffect(() => {
    if (!checking && user?.$id) retryJournalRemoval(user.$id, draftGeneration);
  }, [checking, user?.$id, draftGeneration]);
  useEffect(() => {
    if (!writer || !atRisk) return;
    const navigate = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest("a[href]") && !confirmJournalNavigation(writer, draftGeneration)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    document.addEventListener("click", navigate, true);
    return () => {
      document.removeEventListener("click", navigate, true);
    };
  }, [atRisk, writer, draftGeneration]);

  // Activity hides the page and its dialog portals without losing unsaved
  // review notes or the selected child. A changed account gets a fresh tree.
  return (
    <>
      {checking && <ChatSessionCheck retry={retrySession} />}
      {entered && (
        <Activity key={user?.$id} mode={checking ? "hidden" : "visible"}>
          {children}
        </Activity>
      )}
    </>
  );
}
