"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { MarkdownWithBibleVerses } from "@/components/MarkdownWithBibleVerses";
import { Button } from "@/components/ui/button";
import { recordChatContinuation } from "@/lib/chat-list";
import { clearShareContinuation, isShareToken, pendingShareToken, resumeSharePath, saveShareContinuation, shareAuthQuery } from "@/lib/share-continuation";
import type { SharedMessage } from "@/lib/shared-transcript";
import { sharedConversationText as text } from "./strings";

type Operation = "read" | "continue";

function subscribeToLink(update: () => void) {
  window.addEventListener("hashchange", update);
  window.addEventListener("popstate", update);
  return () => {
    window.removeEventListener("hashchange", update);
    window.removeEventListener("popstate", update);
  };
}

function currentLink() {
  return window.location.hash || (window.location.pathname + window.location.search);
}

export function SharedConversation() {
  // A different fragment represents a different conversation, including same-page navigation.
  // The server always renders the same shell, regardless of the secret in the browser.
  const link = useSyncExternalStore(subscribeToLink, currentLink, () => "");
  const resume = link === resumeSharePath;
  const token = resume ? pendingShareToken() : link.slice(1);
  return <Snapshot key={link} token={isShareToken(token) ? token : null} resume={resume} ready={Boolean(link)} />;
}

function Snapshot({ token, resume, ready }: { token: string | null; resume: boolean; ready: boolean }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [messages, setMessages] = useState<SharedMessage[] | null>(null);
  const [operation, setOperation] = useState<Operation | null>(resume && token ? "continue" : null);
  const [authRequired, setAuthRequired] = useState(false);
  const [unavailable, setUnavailable] = useState(resume && !token);
  const [error, setError] = useState("");
  const activeRequest = useRef<AbortController | null>(null);
  const transcriptHeading = useRef<HTMLHeadingElement>(null);
  const authHeading = useRef<HTMLHeadingElement>(null);

  const request = useCallback(async (action: Operation, signal: AbortSignal) => {
    try {
      const response = await fetch(`/api/web/shared/${action}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        body: JSON.stringify({ token }),
        signal,
      });
      if (signal.aborted) return;
      if (response.status === 404 || response.status === 410) {
        if (pendingShareToken() === token) clearShareContinuation();
        setMessages(null);
        setUnavailable(true);
      } else if (action === "continue" && response.status === 401) {
        setAuthRequired(true);
      } else if (!response.ok) {
        setError(action === "read" ? text.readFailed : text.copyFailed);
      } else {
        const result = await response.json();
        if (signal.aborted) return;
        if (action === "read") {
          setMessages(result.messages);
        } else {
          if (pendingShareToken() === token) clearShareContinuation();
          recordChatContinuation(queryClient, result.chatId);
          router.replace(`/${encodeURIComponent(result.chatId)}`);
        }
      }
    } catch {
      if (!signal.aborted) setError(action === "read" ? text.readFailed : text.copyFailed);
    } finally {
      if (!signal.aborted) {
        activeRequest.current = null;
        setOperation(null);
      }
    }
  }, [queryClient, router, token]);

  useEffect(() => {
    if (resume && token) {
      activeRequest.current = new AbortController();
      void request("continue", activeRequest.current.signal);
    }
    const restore = (event: PageTransitionEvent) => { if (event.persisted) window.location.reload(); };
    window.addEventListener("pageshow", restore);
    return () => {
      activeRequest.current?.abort();
      window.removeEventListener("pageshow", restore);
    };
  }, [request, resume, token]);

  useEffect(() => { if (messages) transcriptHeading.current?.focus(); }, [messages]);
  useEffect(() => { if (authRequired) authHeading.current?.focus(); }, [authRequired]);

  function start(action: Operation) {
    if (!token) { setUnavailable(true); return; }
    if (activeRequest.current) return;
    setOperation(action);
    setAuthRequired(false);
    setError("");
    activeRequest.current = new AbortController();
    void request(action, activeRequest.current.signal);
  }

  function authenticate(path: "/login" | "/register") {
    if (token && saveShareContinuation(token)) router.push(path + shareAuthQuery);
    else setError(text.storageFailed);
  }

  return (
    <main className="mx-auto min-h-[calc(100vh-var(--app-header-height))] w-full max-w-3xl space-y-8 px-4 py-8 sm:px-6 sm:py-12">
      <header className="space-y-3">
        <h1 className="font-serif text-3xl font-bold text-foreground">{text.title}</h1>
        {!unavailable && <p className="text-muted-foreground">{messages || resume ? text.readOnly : text.introduction}</p>}
      </header>
      {unavailable ? <p role="alert">{text.unavailable}</p> : <>
        <div className="space-y-4">
          <Button type="button" disabled={!ready || operation !== null} className="min-h-11 max-w-full whitespace-normal"
            onClick={() => start(messages || resume ? "continue" : "read")}>
            {messages || resume ? text.continue : text.open}
          </Button>
          <p role="status" className="empty:hidden">{operation === "continue" ? text.continuing : operation === "read" ? text.opening : ""}</p>
          {authRequired && <section className="space-y-3" aria-labelledby="share-sign-in">
            <h2 id="share-sign-in" ref={authHeading} tabIndex={-1} className="font-semibold">{text.signInPrompt}</h2>
            <div className="flex flex-wrap gap-2">
              <Button type="button" onClick={() => authenticate("/login")} className="min-h-11">{text.signIn}</Button>
              <Button type="button" onClick={() => authenticate("/register")} variant="outline" className="min-h-11">{text.register}</Button>
            </div>
          </section>}
          {error && <p role="alert">{error}</p>}
        </div>
        {messages && <section aria-labelledby="shared-transcript" className="space-y-4">
          <h2 ref={transcriptHeading} tabIndex={-1} id="shared-transcript" className="font-serif text-xl font-semibold">{text.transcript}</h2>
          <ol className="space-y-4">
            {messages.map((message, index) => <li key={index} className={message.sender === "user"
              ? "ms-auto max-w-[90%] rounded-lg bg-user-message p-4 text-user-message-foreground"
              : "rounded-lg border bg-card p-4 text-card-foreground"}>
              <h3 className="mb-2 text-sm font-semibold">{message.sender === "parrot" ? text.parrot : text.author}</h3>
              <div dir="auto" className="min-w-0 wrap-anywhere leading-relaxed [&>*:last-child]:mb-0">
                <MarkdownWithBibleVerses sharedMessageIndex={index} content={message.content} />
              </div>
            </li>)}
          </ol>
        </section>}
      </>}
    </main>
  );
}
