"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { Loader2, Maximize2, Minimize2, Send, Square } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useAutoGrowingTextarea } from "@/hooks/use-auto-growing-textarea";
import { cn } from "@/lib/utils";
import styles from "./thread.module.css";

export const LANDING_CHAT_DISCLAIMER =
  "The Parrot is not a substitute for your own study, prayer, or pastoral counsel.";

export const CONVERSATION_CHAT_DISCLAIMER =
  "The Parrot can make mistakes. Check important claims against Scripture and your elders/pastors.";

type ChatComposerProps = {
  inThread?: boolean;
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onStop?: () => void;
  onCheck?: () => void;
  retrySend?: boolean;
  tooLong?: boolean;
  earlierQuestion?: string;
  isStreaming?: boolean;
  isSubmitting?: boolean;
  isLoading?: boolean;
  progress?: { title: string; content: string } | null;
  placeholder?: string;
  submitLabel?: string;
  layout?: "inline" | "stacked";
  size?: "default" | "hero";
  disclaimer?: string;
  autoFocus?: boolean;
  error?: string;
};

// Browsers can leave the caret visible but clip the top or bottom of its line.
// Measure the whole draft so a word crossing the caret wraps as it does in the field.
function revealLine(field: HTMLTextAreaElement) {
  if (!field.clientHeight || field.scrollHeight <= field.clientHeight) return;
  const offset = field.selectionDirection === "backward" ? field.selectionStart : field.selectionEnd;
  if (offset === 0 || offset === field.value.length) {
    field.scrollTop = offset ? field.scrollHeight : 0;
    return;
  }
  const style = getComputedStyle(field);
  const mirror = document.createElement("div");
  mirror.style.cssText = `position: absolute; visibility: hidden; inset: 0; box-sizing: border-box;
    width: ${field.clientWidth}px; height: 0; overflow: hidden`;
  for (const property of [
    "font-family", "font-size", "font-style", "font-weight", "line-height", "letter-spacing",
    "padding-left", "padding-right", "word-spacing", "white-space", "word-break", "overflow-wrap", "tab-size", "direction",
  ]) mirror.style.setProperty(property, style.getPropertyValue(property));
  const text = document.createTextNode(field.value);
  mirror.append(text);
  const active = document.createRange();
  active.setStart(text, offset);
  active.setEnd(text, offset + 1);
  field.after(mirror);
  const y = active.getBoundingClientRect().top - mirror.getBoundingClientRect().top;
  mirror.remove();
  const height = parseFloat(style.lineHeight);
  const top = Math.round(y / height) * height;
  const bottom = top + height + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
  if (top < field.scrollTop) field.scrollTop = top;
  else if (bottom > field.scrollTop + field.clientHeight) field.scrollTop = bottom - field.clientHeight;
}

export function ChatComposer({
  inThread = false,
  value,
  onChange,
  onSubmit,
  onStop,
  onCheck,
  retrySend,
  tooLong,
  earlierQuestion,
  isStreaming = false,
  isSubmitting = false,
  isLoading = false,
  progress,
  placeholder = "Type your message...",
  submitLabel = "Send",
  layout = "inline",
  size = "default",
  disclaimer = CONVERSATION_CHAT_DISCLAIMER,
  autoFocus = false,
  error,
}: ChatComposerProps) {
  const isComposingRef = useRef(false);
  const disclaimerId = useId();
  const [expanded, setExpanded] = useState(false);
  const canExpand = inThread && !isLoading && !isStreaming && !isSubmitting;
  if (expanded && !canExpand) setExpanded(false);
  const expandLabel = expanded ? "Return to chat" : "Expand editor";
  // Reserve a stable status row for the whole request, including gaps between
  // progress events. Idle composers reclaim the space on compact screens.
  const hasStatus = Boolean(progress || isLoading || isStreaming || isSubmitting || error);
  const { textareaRef, handleInput } = useAutoGrowingTextarea(value, {
    // The expanded box has a fixed height unrelated to the draft's line count.
    enabled: !expanded,
    reserveFormHeight: inThread,
    minHeight: size === "hero" ? 144 : undefined,
    maxHeight: size === "hero" ? 560 : 200,
    maxViewportRatio: inThread ? 1 : size === "hero" ? 0.6 : 0.4,
  });

  useLayoutEffect(() => {
    const field = textareaRef.current;
    if (!inThread || !field || typeof ResizeObserver === "undefined") return;
    let width = field.clientWidth;
    const observer = new ResizeObserver(() => {
      if (width !== field.clientWidth) {
        width = field.clientWidth;
        handleInput();
      }
      revealLine(field);
    });
    observer.observe(field);
    return () => observer.disconnect();
  }, [inThread, textareaRef, handleInput]);

  const toggleEditor = () => {
    setExpanded(!expanded);
    textareaRef.current?.focus({ preventScroll: true });
  };

  const submit = () => {
    if (tooLong || onCheck || isLoading || isStreaming || isSubmitting || isComposingRef.current || !value.trim()) {
      return;
    }
    setExpanded(false);
    onSubmit();
  };

  return (
    <section
      aria-label="Message composer"
      className={cn(size !== "hero" && "rounded-lg border border-control bg-card p-3 shadow-sm sm:p-4", inThread && styles.composer)}
    >
      <form
        className={cn(
          "flex gap-3",
          layout === "stacked" ? "flex-col" : "items-end",
          size === "hero" && "form-field items-end rounded-2xl p-3 shadow-sm",
        )}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <Textarea
          ref={textareaRef}
          rows={size === "hero" ? undefined : 1}
          autoFocus={autoFocus}
          value={value}
          onInput={handleInput}
          onSelect={inThread ? event => revealLine(event.currentTarget) : undefined}
          onChange={(event) => onChange(event.target.value)}
          onCompositionStart={() => {
            isComposingRef.current = true;
          }}
          onCompositionEnd={() => {
            isComposingRef.current = false;
          }}
          onKeyDown={(event) => {
            if (expanded && event.key === "Escape" && !event.nativeEvent.isComposing && !isComposingRef.current) {
              event.preventDefault();
              toggleEditor();
              return;
            }
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing &&
              !isComposingRef.current
            ) {
              event.preventDefault();
              submit();
            }
          }}
          placeholder={isLoading ? "Loading conversation…" : placeholder}
          aria-label={size === "hero" ? "Your question" : "Your message"}
          aria-describedby={disclaimerId}
          dir="auto"
          disabled={isLoading || isStreaming}
          className={cn(
            "resize-none text-base/relaxed md:text-sm/5",
            layout === "inline" ? "flex-1" : "w-full shrink-0",
            inThread ? [styles.field, expanded ? styles.expanded : !value && styles.empty] : size === "hero"
              ? "min-h-36 max-h-[60vh] border-0 bg-transparent p-1.5 shadow-none focus:outline-none focus:ring-0 sm:text-base/6"
              : "min-h-12 max-h-[200px] sm:min-h-[72px] sm:text-sm/5 [@media(max-height:500px)]:min-h-12",
          )}
        />
        {canExpand && (
          <Button type="button" variant="outline" size="icon" className="size-11 shrink-0"
            title={expandLabel} aria-label={expandLabel} aria-expanded={expanded} onClick={toggleEditor}>
            {expanded ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
          </Button>
        )}
        {onStop ? (
          <Button
            type="button"
            variant="outline"
            className="min-h-11 min-w-20 shrink-0 whitespace-normal"
            onClick={onStop}
          >
            <Square className="h-4 w-4 fill-current" aria-hidden="true" />
            Stop
          </Button>
        ) : onCheck ? (
          <Button type="button" className="min-h-11" onClick={onCheck}>Check again</Button>
        ) : (
          <Button
            type="submit"
            title={retrySend ? "Send again" : submitLabel}
            className={cn(
              "min-h-11 min-w-20 shrink-0 whitespace-normal",
              size === "hero" && "h-auto max-w-full",
              canExpand && !retrySend && styles.send,
            )}
            disabled={tooLong || isLoading || isSubmitting || !value.trim()}
          >
            {isSubmitting ? (
              <Loader2
                className="h-4 w-4 animate-spin motion-reduce:animate-none"
                aria-hidden="true"
              />
            ) : (
              <Send className="h-4 w-4" aria-hidden="true" />
            )}
            <span>{retrySend ? "Send again" : submitLabel}</span>
          </Button>
        )}
      </form>
      <div
        className={cn(
          "text-xs leading-5",
          hasStatus ? "mt-2 h-10 overflow-y-auto" : "sr-only",
        )}
        role={error ? "alert" : "status"}
        aria-live={error ? "assertive" : "polite"}
        tabIndex={progress || error ? 0 : undefined}
      >
        {isLoading && !error ? "Loading conversation…" : error ? (
          <p className="text-destructive">{error}</p>
        ) : progress ? (
          <div className="flex items-start gap-2">
            <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-primary motion-reduce:animate-none" aria-hidden="true" />
            <div>
              <span className="font-medium">{progress.title}</span>{" "}
              <span className="text-muted-foreground">{progress.content}</span>
            </div>
          </div>
        ) : null}
      </div>
      {earlierQuestion && (
        <details>
          <summary className="min-h-11 cursor-pointer py-2 text-sm">Your earlier question wasn’t sent. View or copy it</summary>
          <Textarea
            aria-label="Earlier unsent question"
            readOnly
            value={earlierQuestion}
            onFocus={event => event.currentTarget.select()}
            className="max-h-28"
          />
        </details>
      )}
      {retrySend && (
        <Button type="button" variant="outline" className="mt-2 min-h-11" onClick={() => textareaRef.current?.focus()}>
          Edit question
        </Button>
      )}
      <p
        id={disclaimerId}
        className={cn(
          "mt-3 leading-relaxed text-muted-foreground",
          !inThread && "pb-[max(0rem,env(safe-area-inset-bottom))]",
          size === "hero" ? "text-center text-xs" : "text-[10px] sm:text-[11px]",
        )}
      >
        {disclaimer}
      </p>
    </section>
  );
}
