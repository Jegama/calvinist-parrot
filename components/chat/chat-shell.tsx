"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";

import { AppSidebar } from "@/components/chat-sidebar";
import { Separator } from "@/components/ui/separator";
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";
import type { ChatHistory, ChatSummary } from "@/hooks/use-chat-list";
import { cn } from "@/lib/utils";
import styles from "./thread.module.css";

type ChatShellProps = {
  chats: ChatSummary[];
  history: ChatHistory;
  currentChatId?: string;
  title?: ReactNode;
  toolbarEnd?: ReactNode;
  children: ReactNode;
  onDelete: (chatId: string, version: string) => Promise<void>;
  onRename: (chatId: string, conversationName: string, version: string) => Promise<void>;
  onDeleted?: (chatId: string) => void;
  resizeThread?: (resize: () => void) => void;
};

export function ChatShell({
  chats,
  history,
  currentChatId,
  title,
  toolbarEnd,
  children,
  onDelete,
  onRename,
  onDeleted,
  resizeThread,
}: ChatShellProps) {
  const shell = useRef<HTMLDivElement>(null);
  const writing = Boolean(resizeThread);
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    const element = shell.current;
    if (!resizeThread || !viewport || !element) return;
    // Keep the space in the document stable. A fixed panel follows only
    // visual pan, independent of Safari scrolling or bouncing the document.
    let previous = "";
    const measure = () => {
      const { height, offsetTop, scale } = viewport;
      const layoutHeight = document.documentElement.clientHeight || window.innerHeight;
      const reduced = scale === 1 && height > 0 && height < layoutHeight - 1;
      const top = Math.max(0, offsetTop);
      const bounds = reduced ? `${height}/${top}` : "";
      if (previous === bounds) return;
      previous = bounds;
      resizeThread(() => {
        element.toggleAttribute("data-reduced", reduced);
        element.style.setProperty("--visible-height", `${height}px`);
        element.style.setProperty("--visible-top", `${top}px`);
      });
    };

    // Safari can report the final keyboard geometry after the last event.
    let frame = 0;
    let settle = 0;
    let finalRead = 0;
    const cancel = () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(settle);
      window.clearTimeout(finalRead);
    };
    const refresh = () => {
      measure();
      cancel();
      frame = window.requestAnimationFrame(measure);
      settle = window.setTimeout(measure, 500);
      finalRead = window.setTimeout(measure, 1000);
    };
    refresh();
    window.addEventListener("resize", refresh);
    window.addEventListener("orientationchange", refresh);
    window.addEventListener("scroll", refresh, { passive: true });
    viewport.addEventListener("resize", refresh);
    viewport.addEventListener("scroll", refresh);
    element.addEventListener("focusin", refresh);
    element.addEventListener("focusout", refresh);
    return () => {
      window.removeEventListener("resize", refresh);
      window.removeEventListener("orientationchange", refresh);
      window.removeEventListener("scroll", refresh);
      viewport.removeEventListener("resize", refresh);
      viewport.removeEventListener("scroll", refresh);
      element.removeEventListener("focusin", refresh);
      element.removeEventListener("focusout", refresh);
      cancel();
      element.removeAttribute("data-reduced");
    };
  }, [resizeThread]);

  const historyTrigger = (
    <SidebarTrigger
      aria-label="History"
      title="History"
      className={cn("size-11 shrink-0", title == null && "absolute start-3 top-3 sm:start-4")}
    />
  );

  return (
    <div ref={shell} className={writing ? styles.slot : "contents"}>
      <SidebarProvider
        className={writing ? styles.viewport : undefined}
        style={{ minHeight: writing ? 0 : "calc(100vh - var(--app-header-height))" }}
      >
        <AppSidebar
          key={history.ownerKey}
          chats={chats}
          history={history}
          currentChatId={currentChatId}
          onDelete={onDelete}
          onRename={onRename}
          onDeleted={onDeleted}
        />
        <SidebarInset className={cn("overflow-hidden bg-transparent!", writing
          ? styles.frame
          : "h-[calc(100vh-var(--app-header-height))] min-h-[calc(100vh-var(--app-header-height))]")}>
          <div className={cn("flex h-full min-h-0 flex-col", writing && styles.layout)}>
            {title != null && (
              <header className="z-20 flex min-h-14 shrink-0 items-center gap-2 border-b border-sidebar-border bg-card/95 px-3 py-2 shadow-[0_2px_8px_hsl(var(--foreground)/0.06)] backdrop-blur-sm supports-backdrop-filter:bg-card/85 sm:px-4">
                {historyTrigger}
                <Separator orientation="vertical" className="h-5" />
                <h1 className="min-w-0 flex-1 truncate font-serif text-base font-semibold text-foreground sm:text-lg" dir="auto">
                  {title}
                </h1>
                {toolbarEnd}
              </header>
            )}
            <div className={cn("min-h-0 flex-1", title == null && "relative overflow-y-auto")}>
              {title == null && historyTrigger}
              {children}
            </div>
          </div>
        </SidebarInset>
      </SidebarProvider>
    </div>
  );
}
