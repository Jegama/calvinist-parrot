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
  title: ReactNode;
  toolbarEnd?: ReactNode;
  children: ReactNode;
  onDelete: (chatId: string, version: string) => Promise<void>;
  onRename: (chatId: string, conversationName: string, version: string) => Promise<void>;
  onDeleted?: (chatId: string) => void;
  contentClassName?: string;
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
  contentClassName,
  resizeThread,
}: ChatShellProps) {
  const shell = useRef<HTMLDivElement>(null);
  const writing = Boolean(resizeThread);
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    const element = shell.current;
    if (!resizeThread || !viewport || !element) return;
    // A phone can pan the visual viewport as well as shorten it for the keyboard.
    let lastHeight: number | undefined;
    let lastTop: number | undefined;
    let lastBottom: number | undefined;
    const measure = () => {
      const { height, offsetTop } = viewport;
      // Safari may also scroll the document on focus. Only the visual pan
      // obscures the sticky header. Don't extend the page to follow overscroll.
      const bottom = Math.min(document.documentElement.clientHeight || window.innerHeight,
        height + offsetTop + Math.max(0, window.scrollY));
      if (height === lastHeight && offsetTop === lastTop && bottom === lastBottom) return;
      lastHeight = height;
      lastTop = offsetTop;
      lastBottom = bottom;
      resizeThread(() => {
        element.style.setProperty("--visible-height", `${height}px`);
        element.style.setProperty("--visible-top", `${offsetTop}px`);
        element.style.setProperty("--visible-bottom", `${bottom}px`);
      });
    };
    measure();
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, { passive: true });
    viewport.addEventListener("resize", measure);
    viewport.addEventListener("scroll", measure);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure);
      viewport.removeEventListener("resize", measure);
      viewport.removeEventListener("scroll", measure);
    };
  }, [resizeThread]);

  return (
    <SidebarProvider
      ref={shell}
      style={{ minHeight: writing
        ? "calc(var(--visible-bottom, 100dvh) - var(--app-header-height))"
        : "calc(100vh - var(--app-header-height))" }}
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
          <header className="z-20 flex min-h-14 shrink-0 items-center gap-2 border-b border-sidebar-border bg-card/95 px-3 py-2 shadow-[0_2px_8px_hsl(var(--foreground)/0.06)] backdrop-blur-sm supports-backdrop-filter:bg-card/85 sm:px-4">
            <SidebarTrigger aria-label="History" title="History" className="size-11 shrink-0" />
            <Separator orientation="vertical" className="h-5" />
            <div className="min-w-0 flex-1">
              <h1
                className="truncate font-serif text-base font-semibold text-foreground sm:text-lg"
                dir="auto"
              >
                {title}
              </h1>
            </div>
            {toolbarEnd}
          </header>
          <main className={cn("min-h-0 flex-1", contentClassName)}>{children}</main>
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
