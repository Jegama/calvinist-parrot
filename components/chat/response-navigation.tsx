"use client";

import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { ListOrdered } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import type { ChatMessageRecord } from "@/lib/chat-turns";
import { cn } from "@/lib/utils";

type NavigationProps = {
  responses: ChatMessageRecord[];
  current?: string;
  transcript: RefObject<HTMLDivElement | null>;
  showResponse: (heading: HTMLElement | null) => boolean;
};

function responseKey(message: ChatMessageRecord) {
  return message.requestId ? "request:" + message.requestId : "message:" + message.id;
}

// Read the words already rendered by Markdown. This excludes link destinations,
// hidden comments, list markup and message actions without parsing another copy.
const Preview = memo(function Preview({ message, number }: { message: ChatMessageRecord; number: number }) {
  const text = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const body = document.getElementById("response-" + message.id)?.nextElementSibling;
    const words = body?.textContent?.trim().split(/\s+/, 6).filter(Boolean) ?? [];
    // A full paragraph may have no spaces. Count code points, not UTF-16 units.
    const characters = Array.from(words.slice(0, 5).join(" "));
    const preview = characters.slice(0, 80).join("") + (words.length > 5 || characters.length > 80 ? "…" : "");
    if (text.current) text.current.textContent = preview ? " · " + preview : "";
  }, [message]);
  return <>Response {number}<bdi ref={text} /></>;
});

export const ResponseList = memo(function ResponseList({ responses, current, transcript, showResponse }: NavigationProps) {
  const [open, setOpen] = useState(false);
  const destination = useRef<HTMLElement | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button ref={trigger} type="button" variant="ghost" className="size-11 shrink-0 px-0 xl:w-auto xl:px-3"
          aria-label="Jump to response" title="Jump to response">
          <ListOrdered aria-hidden="true" />
          <span className="hidden xl:inline">Jump to response</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="motion-reduce:animate-none! motion-reduce:transition-none! max-h-[85dvh] w-[calc(100%-1.5rem)] grid-rows-[auto_minmax(0,1fr)] gap-2 rounded-lg p-3 [&>button]:top-1 [&>button]:right-1 [&>button]:grid [&>button]:size-11 [&>button]:place-items-center"
        onOpenAutoFocus={event => {
          const item = list.current?.querySelector<HTMLButtonElement>('[aria-current="true"]');
          if (item) {
            event.preventDefault();
            item.focus();
          }
        }}
        onCloseAutoFocus={event => {
          if (showResponse(destination.current)) event.preventDefault();
          else if (!trigger.current && document.activeElement === document.body) {
            // A failed first stream can remove both the response and the list.
            transcript.current?.focus({ preventScroll: true });
          }
          destination.current = null;
        }}
      >
        <div className="px-2 pt-2 pe-10">
          <DialogTitle>Jump to response</DialogTitle>
          <DialogDescription className="mt-1">Choose a Parrot response to read.</DialogDescription>
        </div>
        <div ref={list} className="min-h-0 overflow-y-auto overscroll-contain p-1">
          {responses.map((message, index) => (
            <button key={responseKey(message)} type="button" aria-current={current === message.id || undefined}
              className="block min-h-12 w-full cursor-pointer rounded-md px-3 py-2 text-start text-sm wrap-anywhere hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring aria-current:bg-secondary aria-current:font-semibold aria-current:text-secondary-foreground"
              onClick={() => {
                // The heading stays mounted if a temporary stream ID is
                // replaced while the dialog closes. Otherwise return to its trigger.
                destination.current = document.getElementById("response-" + message.id);
                setOpen(false);
              }}
            >
              <Preview message={message} number={index + 1} />
            </button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
});

const railMedia = "(min-width: 48rem) and (pointer: fine)";

export const ResponseRail = memo(function ResponseRail({ responses, current, transcript, showResponse }: NavigationProps) {
  const [focused, setFocused] = useState<string>();
  const [preview, setPreview] = useState<string>();
  const restoreFocus = useCallback((node: HTMLButtonElement | null) => {
    if (!node) return;
    return () => {
      if (node === document.activeElement) transcript.current?.focus({ preventScroll: true });
    };
  }, [transcript]);

  useLayoutEffect(() => {
    if (!focused && !preview) return;
    const media = window.matchMedia?.(railMedia);
    if (!media) return;
    function onChange() {
      if (media.matches) return;
      if (focused) transcript.current?.focus({ preventScroll: true });
      setPreview(undefined);
    }
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [focused, preview, transcript]);

  // A pointer can open a preview while keyboard focus is outside the rail.
  useEffect(() => {
    if (!preview) return;
    function dismiss(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape" && !event.isComposing) setPreview(undefined);
    }
    document.addEventListener("keydown", dismiss);
    return () => document.removeEventListener("keydown", dismiss);
  }, [preview]);

  const active = (focused && responses.find(message => responseKey(message) === focused))
    || responses.find(message => message.id === current) || responses[0];

  function browse(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    let next: number;
    switch (event.key) {
      case "ArrowUp": case "ArrowLeft": next = Math.max(0, index - 1); break;
      case "ArrowDown": case "ArrowRight": next = Math.min(responses.length - 1, index + 1); break;
      case "Home": next = 0; break;
      case "End": next = responses.length - 1; break;
      default: return;
    }
    event.preventDefault();
    const target = event.currentTarget.parentElement?.children[next] as HTMLButtonElement | undefined;
    target?.focus({ preventScroll: true });
  }

  return (
    <nav aria-label="Parrot responses" aria-orientation="vertical" role="toolbar"
      className="order-last my-2 hidden w-9 shrink-0 flex-col items-end [@media(min-width:48rem)_and_(pointer:fine)]:flex">
      {/* Grow sideways into the clickable preview. Growing vertically
          would move the next marker out from under the pointer. */}
      {responses.map((message, index) => (
        <button type="button" key={responseKey(message)} ref={restoreFocus} aria-current={message.id === current || undefined}
          aria-labelledby={"marker-" + message.id}
          tabIndex={message === active ? 0 : -1}
          className="group relative min-h-0 w-7 flex-1 cursor-pointer hover:z-10 hover:w-9 focus-visible:z-10 focus-visible:w-9 focus-visible:outline-2 focus-visible:outline-ring"
          onMouseEnter={() => setPreview(responseKey(message))}
          onMouseLeave={() => setPreview(shown => shown === responseKey(message) ? focused : shown)}
          onFocus={() => {
            setFocused(responseKey(message));
            setPreview(responseKey(message));
          }}
          onBlur={event => {
            // Some browsers blur the hidden button before the media event.
            if (!event.relatedTarget && window.matchMedia?.(railMedia).matches === false) {
              transcript.current?.focus({ preventScroll: true });
            }
            setFocused(undefined);
            setPreview(shown => shown === responseKey(message) ? undefined : shown);
          }}
          onKeyDown={event => browse(event, index)}
          onClick={() => showResponse(document.getElementById("response-" + message.id))}
        >
          <span aria-hidden="true" className="pointer-events-none absolute start-1/2 top-1/2 h-px w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-muted-foreground group-hover:h-1 group-hover:w-6 group-focus-visible:h-1 group-focus-visible:w-6 group-aria-current:h-1 group-aria-current:w-5 group-aria-current:bg-primary" />
          <span id={"marker-" + message.id} hidden={preview !== responseKey(message)} className={cn("absolute end-full min-h-11 w-max max-w-[min(18rem,50vw)] rounded-lg border bg-popover px-3 py-2 text-start text-sm wrap-anywhere text-popover-foreground shadow-lg",
            index < responses.length / 2 ? "top-1/2 -translate-y-2" : "bottom-1/2 translate-y-2")}>
            <Preview message={message} number={index + 1} />
          </span>
        </button>
      ))}
    </nav>
  );
});
