"use client";

import { memo, useEffect, useRef } from "react";
import { AlertCircle, CircleStop } from "lucide-react";

import { MarkdownWithBibleVerses } from "@/components/MarkdownWithBibleVerses";
import { MessageActions } from "@/components/chat/message-actions";
import { SourcesAndProcess } from "@/components/chat/sources-and-process";
import { Button } from "@/components/ui/button";
import { copySelectedMessageContent } from "@/lib/chat-copy";
import type { ChatMessageRecord, ChatTurn as ChatTurnType } from "@/lib/chat-turns";

type ChatTurnProps = {
  turn: ChatTurnType;
  visibilityOperation?: string;
  onReplyVisible: (operation: string) => void;
  onSourcesToggle: () => void;
  onEdit?: (message: ChatMessageRecord) => void;
  onRetry?: (turn: ChatTurnType) => void;
};

export const ChatTurn = memo(function ChatTurn({ turn, visibilityOperation, onReplyVisible, onSourcesToggle, onEdit, onRetry }: ChatTurnProps) {
  const userContentRef = useRef<HTMLDivElement>(null);
  const assistantContentRef = useRef<HTMLDivElement>(null);

  // Only confirm an answer the website has actually rendered in the viewport.
  // Waiting for the persisted transcript excludes partial, failed or stopped streams.
  useEffect(() => {
    const node = assistantContentRef.current;
    if (!node || !visibilityOperation || typeof IntersectionObserver === "undefined") return;
    let intersecting = false;
    let reported = false;
    const report = () => {
      if (reported || !intersecting || document.visibilityState !== "visible") return;
      reported = true;
      observer.disconnect();
      onReplyVisible(visibilityOperation);
    };
    const observer = new IntersectionObserver(([entry]) => {
      intersecting = entry.isIntersecting;
      report();
    });
    observer.observe(node);
    document.addEventListener("visibilitychange", report);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", report);
    };
  }, [visibilityOperation, onReplyVisible]);

  return (
    <article
      className="space-y-4 scroll-mt-20"
      aria-label="Conversation turn"
      data-turn-key={turn.key}
      data-request-id={turn.requestId ?? undefined}
    >
      {turn.user ? (
        <section className="ms-auto w-fit max-w-[min(90%,42rem)]">
          <div className="rounded-lg bg-user-message px-4 py-3 text-user-message-foreground shadow-xs">
            <p className="mb-1 text-sm font-semibold">You</p>
            <div
              ref={userContentRef}
              data-message-text
              dir="auto"
              className="wrap-break-word [&>*:last-child]:mb-0"
              onCopy={(event) => {
                if (userContentRef.current) {
                  copySelectedMessageContent(
                    event.nativeEvent,
                    userContentRef.current,
                  );
                }
              }}
            >
              <MarkdownWithBibleVerses content={turn.user.content} />
            </div>
          </div>
          <div className="mt-1 flex justify-end">
            <MessageActions
              markdown={turn.user.content}
              contentRef={userContentRef}
              ariaLabel="Actions for your message"
              onEdit={onEdit ? () => onEdit(turn.user!) : undefined}
            />
          </div>
        </section>
      ) : null}

      <SourcesAndProcess sources={turn.sources} onToggle={onSourcesToggle} />

      {turn.assistant ? (
        <section className="max-w-[72ch]">
          <div className="rounded-lg border border-border/70 bg-card/85 px-4 py-4 text-card-foreground shadow-xs sm:px-5">
            <h2 id={"response-" + turn.assistant.id} data-response-id={turn.assistant.id} tabIndex={-1}
              className="mb-2 rounded-sm text-sm font-semibold text-accent focus-visible:outline-2 focus-visible:outline-ring">
              Parrot
            </h2>
            <div
              ref={assistantContentRef}
              data-message-text
              dir="auto"
              className="wrap-break-word leading-7 [&>*:last-child]:mb-0"
              onCopy={(event) => {
                if (assistantContentRef.current) {
                  copySelectedMessageContent(
                    event.nativeEvent,
                    assistantContentRef.current,
                  );
                }
              }}
            >
              <MarkdownWithBibleVerses content={turn.assistant.content} />
            </div>
          </div>
          <div className="mt-1 flex justify-start">
            <MessageActions
              markdown={turn.assistant.content}
              contentRef={assistantContentRef}
              ariaLabel="Actions for Parrot's message"
            />
          </div>
        </section>
      ) : null}

      {turn.failure || onRetry ? (
        <section
          className="max-w-[72ch] rounded-lg border border-destructive/50 bg-destructive/10 p-4"
          role="alert"
        >
          <div className="flex items-start gap-3">
            <AlertCircle
              className="mt-0.5 h-5 w-5 shrink-0 text-destructive"
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-foreground">
                {onRetry ? "Your question was saved. The reply stopped." : "We couldn’t finish this response."}
              </p>
              {onRetry && (
                <Button
                  type="button"
                  size="sm"
                  className="mt-3 min-h-11"
                  onClick={() => onRetry(turn)}
                  disabled={!turn.requestId}
                >
                  Retry reply
                </Button>
              )}
            </div>
          </div>
        </section>
      ) : null}

      {turn.stopped && !onRetry ? (
        <section
          className="max-w-[72ch] rounded-lg border border-border bg-muted/35 p-4"
          aria-live="polite"
        >
          <div className="flex items-center gap-3 text-sm text-muted-foreground">
            <CircleStop className="h-5 w-5 shrink-0" aria-hidden="true" />
            Response stopped.
          </div>
        </section>
      ) : null}
    </article>
  );
}, (previous, next) => {
  // Grouping creates new turn/source arrays during streaming. Compare immutable
  // message references so only the turn receiving a token has to render again.
  const a = previous.turn;
  const b = next.turn;
  return (
    previous.visibilityOperation === next.visibilityOperation &&
    previous.onReplyVisible === next.onReplyVisible &&
    previous.onSourcesToggle === next.onSourcesToggle &&
    previous.onEdit === next.onEdit &&
    previous.onRetry === next.onRetry &&
    a.key === b.key &&
    a.requestId === b.requestId &&
    a.user === b.user &&
    a.assistant === b.assistant &&
    a.failure === b.failure &&
    a.stopped === b.stopped &&
    a.sources.length === b.sources.length &&
    a.sources.every((source, index) => source === b.sources[index])
  );
});
