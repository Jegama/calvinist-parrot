"use client";

import * as React from "react";
import type { CSSProperties } from "react";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { MoreHorizontal, Pencil, Plus, Search, Trash2, X } from "lucide-react";

import { ChatVersionChanged, type ChatHistory, type ChatSummary } from "@/hooks/use-chat-list";
import { chatTitleMatches, groupChatsByDate } from "@/lib/chat-list";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { SheetClose } from "@/components/ui/sheet";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInput,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";

interface AppSidebarProps extends React.ComponentProps<typeof Sidebar> {
  chats: ChatSummary[];
  history: ChatHistory;
  currentChatId?: string;
  onDelete: (chatId: string, version: string) => Promise<void>;
  onRename: (chatId: string, conversationName: string, version: string) => Promise<void>;
  onDeleted?: (chatId: string) => void;
}

type PendingAction = { type: "rename" | "delete"; chat: ChatSummary; conflict?: boolean } | null;

// Keep a single filter in the tab across chat routes. A fresh guest page
// must confirm its owner before restoring it. Edits while waiting win,
// including an explicit Clear search.
const searchKey = ["chat-title-search"];

// A guest refresh can remove a focused control. A stable callback ref
// hands focus back before removal without moving it on other updates.
function useFocusOnRemoval(target: React.RefObject<HTMLElement | null>) {
  return React.useCallback((node: HTMLElement | null) => {
    if (!node) return;
    return () => {
      if (node.contains(document.activeElement)) target.current?.focus();
    };
  }, [target]);
}

function useTitleSearch(owner: string | null, transcriptOwner: string | null) {
  const client = useQueryClient();
  const { data } = useQuery<{ owner: string; value: string } | null>({
    queryKey: searchKey, queryFn: skipToken, gcTime: Infinity,
  });
  const [edit, setQuery] = React.useState<string | null>(null);
  const [previousOwner, setPreviousOwner] = React.useState(owner);
  // Mask the local copy immediately when verification lapses. The cache
  // can restore it after a match, unless a new edit was made while waiting.
  if (owner !== previousOwner) {
    setPreviousOwner(owner);
    if (previousOwner) setQuery(null);
  }
  const query = edit ?? (owner && owner === data?.owner ? data.value : "");
  // During the initial list read, a confirmed transcript can identify the
  // guest typing a new filter. After verification lapses the prior transcript
  // cannot bind a new search, so retire the old filter and keep edits local.
  const writer = owner ?? (edit !== null ? transcriptOwner : null);
  React.useEffect(() => {
    if (writer || edit !== null) client.setQueryData(searchKey, writer ? { owner: writer, value: query } : null);
  }, [client, writer, query, edit]);
  return [query, setQuery] as const;
}

export function AppSidebar({
  chats,
  history,
  currentChatId,
  onDelete,
  onRename,
  onDeleted,
  className,
  style,
  ...props
}: AppSidebarProps) {
  const [query, setQuery] = useTitleSearch(history.searchOwner, history.transcriptOwner);
  const [pendingAction, setPendingAction] = React.useState<PendingAction>(null);
  const [renameValue, setRenameValue] = React.useState("");
  const [isSaving, setIsSaving] = React.useState(false);
  const [announcement, setAnnouncement] = React.useState("");
  const searchId = React.useId();
  const search = React.useRef<HTMLInputElement>(null);
  const dialog = React.useRef<HTMLDivElement>(null);
  const cancel = React.useRef<HTMLButtonElement>(null);
  const restoreSearch = useFocusOnRemoval(search);
  const restoreCancel = useFocusOnRemoval(cancel);
  const { isMobile, open, openMobile, setOpen, setOpenMobile } = useSidebar();
  const visible = isMobile ? openMobile : open;
  const wasVisible = React.useRef(visible);

  // At the breakpoint the search input moves between a Sheet portal and
  // the desktop column. Only follow the reader if they were editing it.
  const lastLayout = React.useRef(isMobile);
  const selection = React.useRef<Pick<HTMLInputElement, "selectionStart" | "selectionEnd" | "selectionDirection"> | null>(null);
  const connectSearch = React.useCallback((node: HTMLInputElement | null) => {
    search.current = node;
    if (!node || !visible) return;
    const saved = selection.current;
    if (saved) {
      selection.current = null;
      node.focus({ preventScroll: true });
      node.setSelectionRange(saved.selectionStart, saved.selectionEnd, saved.selectionDirection ?? undefined);
    }
    return () => {
      if (node === document.activeElement) {
        const { selectionStart, selectionEnd, selectionDirection } = node;
        selection.current = { selectionStart, selectionEnd, selectionDirection };
      }
      search.current = null;
    };
  }, [visible]);

  React.useLayoutEffect(() => {
    if (lastLayout.current === isMobile) {
      if (!visible) selection.current = null;
      return;
    }
    lastLayout.current = isMobile;
    if (!isMobile) setOpenMobile(false);
    if (!selection.current) return;
    if (isMobile) setOpenMobile(true);
    else if (!open) setOpen(true);
  }, [isMobile, open, visible, setOpen, setOpenMobile]);

  // The list is loaded by the page, even with the drawer closed. Refresh
  // a cached result on opening, without restarting an in-flight lookup.
  React.useEffect(() => {
    if (visible && !wasVisible.current && history.status === "ready") history.refreshIfStale();
    wasVisible.current = visible;
  }, [visible, history]);
  // Some WebKit hosts expose a system name such as "C" in navigator.language.
  // Use the runtime's supported locale for both formatting and title search.
  const dateFormatter = React.useMemo(
    () => new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }),
    [],
  );
  const locale = dateFormatter.resolvedOptions().locale;

  const visibleChats = React.useMemo(
    () =>
      chats.filter((chat) =>
        chatTitleMatches(chat.conversationName || "Unnamed Conversation", query, locale),
      ),
    [chats, locale, query],
  );
  const groups = React.useMemo(() => groupChatsByDate(visibleChats), [visibleChats]);
  const failed = history.status === "error" || history.status === "stale";
  const unverified = history.status === "loading" || history.status === "error";
  // A dropped response can hide a successful write. Allow another explicit
  // submission only after a fresh read confirms the original row is intact.
  const target = pendingAction?.chat;
  const checkedTarget = history.status === "ready" && history.checkedAfterFailure && target?.modifiedAt &&
    chats.some(chat => chat.id === target.id && chat.modifiedAt === target.modifiedAt &&
      chat.conversationName === target.conversationName);
  const blocked = isSaving || unverified || !!pendingAction?.conflict || (!!announcement && !checkedTarget) ||
    (pendingAction?.type === "rename" && !renameValue.trim());
  // The modal hides the sidebar's status. Announce recovery here only
  // if this dialog actually stayed open through a guest check.
  const [dialogChecked, setDialogChecked] = React.useState(false);
  if (pendingAction && unverified && !dialogChecked) setDialogChecked(true);
  if (!pendingAction && dialogChecked) setDialogChecked(false);
  const notice = {
    loading: "Loading conversations…",
    refreshing: "Refreshing saved results…",
    error: "We couldn’t load your conversations.",
    stale: chats.length ? "Showing saved results. We couldn’t refresh your conversations." : "We couldn’t refresh your conversations.",
    ready: chats.length ? "" : "No conversations yet. Start a chat to see it here.",
  }[history.status];
  const mergedStyle = {
    ...style,
    top: "var(--app-header-height)",
    height: "calc(100vh - var(--app-header-height))",
    borderColor: "hsl(var(--sidebar-border))",
    boxShadow: "2px 0 8px hsl(var(--foreground) / 0.04)",
  } as CSSProperties;

  const openRename = (chat: ChatSummary) => {
    setAnnouncement("");
    setRenameValue(chat.conversationName);
    setPendingAction({ type: "rename", chat });
  };

  const cancelAction = () => {
    if (isSaving) return;
    setAnnouncement("");
    setPendingAction(null);
  };

  const finishAction = async () => {
    if (!pendingAction?.chat.modifiedAt || blocked) return;
    setAnnouncement("");
    setIsSaving(true);
    try {
      if (pendingAction.type === "rename") {
        await onRename(pendingAction.chat.id, renameValue.trim(), pendingAction.chat.modifiedAt);
        setAnnouncement("Conversation renamed.");
      } else {
        await onDelete(pendingAction.chat.id, pendingAction.chat.modifiedAt);
        // The reader may have gone Back to another chat during the write.
        if (dialog.current?.isConnected) onDeleted?.(pendingAction.chat.id);
        setAnnouncement("Conversation deleted.");
      }
      setPendingAction(null);
    } catch (error) {
      if (error instanceof ChatVersionChanged) {
        setPendingAction({ ...pendingAction, conflict: true });
        setAnnouncement("This conversation changed. Close this dialog and select the updated conversation in History to try again.");
        return;
      }
      setAnnouncement(
        pendingAction.type === "rename"
          ? "We couldn’t confirm the rename. Check history before trying again."
          : "We couldn’t confirm the deletion. Check history before trying again.",
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <>
      <Sidebar
        {...props}
        className={`${className ?? ""} transition-[top,height] duration-200 motion-reduce:transition-none`}
        style={mergedStyle}
      >
        <SidebarHeader className="gap-1 p-3">
          <div className="flex gap-2">
            <Button
              asChild
              variant={currentChatId ? "default" : "outline"}
              className={cn(
                "min-h-11 flex-1 justify-start",
                !currentChatId && "border-primary/60 bg-transparent shadow-none hover:border-primary hover:bg-primary/10 dark:border-primary/50 dark:text-primary dark:hover:border-primary",
              )}
            >
              <Link href="/" prefetch={false}>
                <Plus className="h-4 w-4" />
                New chat
              </Link>
            </Button>
            {isMobile && (
              <SheetClose asChild>
                <Button variant="ghost" size="icon" className="size-11" aria-label="Close history">
                  <X />
                </Button>
              </SheetClose>
            )}
          </div>
          <div className="flex min-h-11 items-center justify-between gap-1">
            <label htmlFor={searchId} className="text-sm font-medium">Search chat titles</label>
            {query && (
              <Button ref={restoreSearch} type="button" variant="ghost" size="sm" className="min-h-11 px-1" onClick={() => {
                setQuery("");
                search.current?.focus();
              }}>
                Clear search
              </Button>
            )}
          </div>
          <div className="relative">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute inset-s-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            />
            <SidebarInput
              id={searchId}
              ref={connectSearch}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="h-11 bg-input-bg ps-8"
            />
          </div>
          <div role="status" aria-atomic="true" className="text-sm">
            {notice}
            {notice && chats.length > 0 && " "}
            {chats.length > 0 && visibleChats.length === 0 && <p>No titles match your search.</p>}
            {visibleChats.length > 0 && (
              <span className="sr-only">
                {visibleChats.length} {query.trim()
                  ? visibleChats.length === 1 ? "matching title." : "matching titles."
                  : visibleChats.length === 1 ? "conversation." : "conversations."}
              </span>
            )}
          </div>
          {failed && (
            <Button ref={restoreSearch} type="button" variant="outline" className="min-h-11" onClick={() => {
              search.current?.focus();
              history.retry();
            }}>
              Retry
            </Button>
          )}
        </SidebarHeader>
        {/* In landscape the warning can fill the panel. Scroll it with the results. */}
        <SidebarContent className="[@media(max-height:32rem)]:flex-none [@media(max-height:32rem)]:overflow-visible">
          {groups.map((group) => (
            <SidebarGroup key={group.key} className="pt-1">
              <SidebarGroupLabel className="font-semibold">
                {group.label}
              </SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {group.chats.map((chat) => (
                    <SidebarMenuItem key={chat.id} ref={restoreSearch}>
                      <SidebarMenuButton
                        asChild
                        isActive={chat.id === currentChatId}
                        size="lg"
                        className="sidebar-button h-auto min-h-12 pe-11 data-[active=true]:underline underline-offset-2"
                      >
                        <Link
                          href={`/${chat.id}`}
                          aria-current={chat.id === currentChatId ? "page" : undefined}
                          prefetch={false}
                          title={chat.modifiedAt
                            ? `${chat.conversationName || "Unnamed Conversation"} — ${dateFormatter.format(new Date(chat.modifiedAt))}`
                            : chat.conversationName}
                        >
                          <span className="min-w-0 text-start leading-snug">
                            <span className="line-clamp-2 whitespace-normal wrap-break-word">
                              {chat.conversationName || "Unnamed Conversation"}
                            </span>
                            {chat.startedViaMcp && (
                              <span className="block text-xs font-medium">Read-only · Started via MCP</span>
                            )}
                          </span>
                        </Link>
                      </SidebarMenuButton>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <SidebarMenuAction
                            aria-label={`Actions for ${chat.conversationName || "Unnamed Conversation"}`}
                            className="top-2 h-8 w-8"
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </SidebarMenuAction>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="max-w-64" onCloseAutoFocus={event => {
                          // The portalled menu may have lost its trigger in the same refresh.
                          const trigger = (event.currentTarget as HTMLElement).getAttribute("aria-labelledby");
                          if (!trigger || document.getElementById(trigger)) return;
                          event.preventDefault();
                          if (document.activeElement === document.body || document.activeElement === search.current?.closest('[data-sidebar="sidebar"]')) {
                            search.current?.focus();
                          }
                        }}>
                          {!chat.modifiedAt && (
                            <DropdownMenuItem onSelect={history.retry}>
                              Refresh history to manage this conversation
                            </DropdownMenuItem>
                          )}
                          {chat.modifiedAt && !chat.startedViaMcp && (
                            <DropdownMenuItem
                              className="whitespace-normal"
                              onSelect={() => openRename(chat)}
                            >
                              <Pencil className="h-4 w-4" />
                              Rename
                            </DropdownMenuItem>
                          )}
                          {chat.modifiedAt && (
                            <DropdownMenuItem
                              className="whitespace-normal text-destructive focus:bg-destructive focus:text-destructive-foreground"
                              onSelect={() => {
                                setAnnouncement("");
                                setPendingAction({ type: "delete", chat });
                              }}
                            >
                              <Trash2 className="h-4 w-4" />
                              Delete
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          ))}
        </SidebarContent>
      </Sidebar>

      <Dialog
        open={Boolean(pendingAction)}
        onOpenChange={(open) => {
          if (!open) cancelAction();
        }}
      >
        <DialogContent ref={dialog} tabIndex={-1} onCloseAutoFocus={event => {
          event.preventDefault();
          search.current?.focus();
        }}>
          <DialogHeader>
            <DialogTitle>
              {pendingAction?.type === "rename"
                ? "Rename conversation"
                : "Delete conversation?"}
            </DialogTitle>
            <DialogDescription>
              {pendingAction?.type === "rename"
                ? "Choose a clear name you will recognize later."
                : "This permanently removes the conversation and its messages."}
            </DialogDescription>
          </DialogHeader>
          {pendingAction?.type === "rename" ? (
            <Input
              autoFocus
              value={unverified ? "" : renameValue}
              readOnly={unverified || isSaving || pendingAction.conflict}
              onChange={(event) => setRenameValue(event.target.value)}
              maxLength={120}
              aria-label="Conversation name"
              className="bg-input-bg"
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void finishAction();
                }
              }}
            />
          ) : null}
          <p role="status" className={unverified ? "text-sm" : "sr-only"}>
            {unverified ? notice : dialogChecked ? "History loaded." : ""}
          </p>
          {pendingAction && announcement && <p role="alert" className="text-sm">{announcement}</p>}
          <DialogFooter className="gap-2">
            <Button
              ref={cancel}
              type="button"
              variant="outline"
              onClick={cancelAction}
              disabled={isSaving}
            >
              {pendingAction?.conflict ? "Close" : "Cancel"}
            </Button>
            {failed && (unverified || announcement) && !isSaving && (
              <Button ref={restoreCancel} type="button" onClick={history.retry}>Retry</Button>
            )}
            <Button
              key={unverified ? "checking" : "confirm"}
              ref={restoreCancel}
              type="button"
              variant={pendingAction?.type === "delete" ? "destructive" : "default"}
              onClick={() => {
                // Both action buttons become disabled during the request.
                dialog.current?.focus();
                void finishAction();
              }}
              disabled={blocked}
            >
              {isSaving
                ? "Saving…"
                : pendingAction?.type === "rename"
                  ? "Rename"
                  : "Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <p className="sr-only" aria-live="polite">
        {!pendingAction && announcement}
      </p>
    </>
  );
}
