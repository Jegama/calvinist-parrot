"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { useAuth } from "@/hooks/use-auth";
import type { CreateChatRequest } from "@/lib/api/contracts/chat";
import { continuedChat, takeChatContinuation } from "@/lib/chat-list";
import { accountDraftScope } from "@/lib/question-draft";

export class ChatSessionChanged extends Error {}
export class ChatVersionChanged extends Error {}

class HistoryOwnerChanged extends ChatSessionChanged {
  constructor(readonly owner: string) { super(); }
}

const chatSummary = z.object({
  id: z.string().min(1),
  conversationName: z.string(),
  modifiedAt: z.string().refine(date => Number.isFinite(Date.parse(date))),
  startedViaMcp: z.boolean().optional(),
});
// Create and branch receipts lack modifiedAt. Keep those dates absent
// until a server read supplies a timestamp, regardless of client clock.
type SavedChat = z.infer<typeof chatSummary>;
export type ChatSummary = Omit<SavedChat, "modifiedAt"> & { modifiedAt?: string };

function newer(candidate: ChatSummary, current: ChatSummary) {
  return !!candidate.modifiedAt && (!current.modifiedAt || Date.parse(candidate.modifiedAt) > Date.parse(current.modifiedAt));
}

export type ChatHistory = {
  status: "loading" | "refreshing" | "ready" | "error" | "stale";
  ownerKey: string;
  searchOwner: string | null;
  transcriptOwner: string | null;
  checkedAfterFailure: boolean;
  refreshIfStale: () => void;
  retry: () => void;
};

type ChatList = { chats: ChatSummary[]; guestScope: string | null; readCount: number };
type HistoryTarget = { chatId: string; version: string };

// Back can return to a chat while an action is in flight. Keep confirmations
// only for the open chat, by reader, even while its transcript is loading.
// A deletion (null) supersedes any rename for that reader.
type ChatReceipts = Record<string, SavedChat | null>;
const receiptKey = (id?: string) => ["chat-receipts", id];
const rejectionKey = (owner: string | null) => ["chat-owner-recheck", owner];

async function loadChats(userId: string | undefined, signal: AbortSignal) {
  const response = await fetch("/api/user-chats", {
    headers: userId ? { "x-parrot-draft-scope": await accountDraftScope(userId) } : {},
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
  });
  if (response.status === 412) throw new ChatSessionChanged();
  if (!response.ok) {
    throw new Error("Failed to load chats");
  }
  const guestScope = response.headers.get("x-parrot-guest-scope");
  if (userId ? guestScope : !guestScope) throw new ChatSessionChanged();
  const json = await response.json();
  return { chats: chatSummary.array().parse(json?.chats), guestScope };
}

// Keep the check above the actor-keyed editor. A fresh page already has an
// auth lookup underway. On client navigation the provider may still hold
// another account, even when nobody explicitly signed out.
export function useChatSession() {
  const { user, refresh } = useAuth();
  const [checkOnEntry] = useState(Boolean(user));
  const [restoration, setRestoration] = useState<"checking" | "failed" | null>(checkOnEntry ? "checking" : null);
  const pendingCheck = useRef<symbol | null>(null);
  const queryClient = useQueryClient();

  const check = useCallback(async () => {
    const returning = Symbol();
    pendingCheck.current = returning;
    const confirmed = await refresh({ requireConfirmation: true });
    if (pendingCheck.current !== returning) return;
    if (confirmed) pendingCheck.current = null;
    setRestoration(confirmed ? null : "failed");
  }, [refresh]);

  const reverify = useCallback(() => {
    flushSync(() => setRestoration("checking"));
    queryClient.removeQueries({ queryKey: ["chat-list"] });
    return check();
  }, [check, queryClient]);

  useEffect(() => {
    // Let a synchronous unmount or Strict Mode replay cancel the lookup.
    // The initial render is already masked, before any effects run.
    let entering = checkOnEntry;
    if (entering) queueMicrotask(() => { if (entering) void check(); });
    // A cached document keeps its React tree, even when another tab has
    // changed cookies. Remove the private UI before the browser freezes it.
    const suspend = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      entering = false;
      pendingCheck.current = null;
      flushSync(() => setRestoration("checking"));
    };
    const resume = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      void reverify();
    };
    window.addEventListener("pagehide", suspend);
    window.addEventListener("pageshow", resume);
    return () => {
      entering = false;
      window.removeEventListener("pagehide", suspend);
      window.removeEventListener("pageshow", resume);
      // Leaving a masked page also removes its retry button. Return auth
      // to its normal lookup so the next page is not left waiting.
      if (pendingCheck.current) {
        pendingCheck.current = null;
        void refresh();
      }
    };
  }, [check, checkOnEntry, refresh, reverify]);

  return { suspended: Boolean(restoration), confirm: check, reverify, retrySession: restoration === "failed" ? reverify : undefined };
}

export function useChatList(
  userId: string | undefined,
  authLoading: boolean,
  reverify: () => void,
  transcript?: (SavedChat & { guestScope: string | null }) | null,
  openChatId = transcript?.id,
) {
  // A new mount cannot know whether the opaque guest cookie has changed.
  // Never seed its sidebar from another mount's anonymous cache.
  const [guestKey] = useState(() => `guest:${crypto.randomUUID()}`);
  const actorKey = userId ? `account:${userId}` : guestKey;
  const queryClient = useQueryClient();
  const queryKey = useMemo(() => ["chat-list", actorKey], [actorKey]);
  const checkingOwner = useRef(false);
  const { data: receipts } = useQuery<ChatReceipts>({
    queryKey: receiptKey(openChatId), queryFn: skipToken, gcTime: 0,
  });

  const query = useQuery<ChatList>({
    queryKey,
    // Once a read confirms a changed owner, only a new session check
    // may re-enable this list. A later outage must not expose it again.
    enabled: current => !authLoading && !(current.state.error instanceof ChatSessionChanged),
    queryFn: async ({ signal }) => {
      const previous = queryClient.getQueryState<ChatList>(queryKey);
      // A new refetch can discover another owner change. Session rechecks
      // clear this cache first, so their initial read cannot restart a loop.
      if (previous?.data || previous?.errorUpdateCount) checkingOwner.current = false;
      const previousGuest = previous?.data?.guestScope;
      const continuation = userId && queryClient.getQueryData<string>(continuedChat);
      const list = await loadChats(userId, signal);
      if (previousGuest && previousGuest !== list.guestScope) throw new ChatSessionChanged();
      // An authoritative read supersedes the handoff even if the transcript
      // has yet to arrive. A later outage must not revive an excluded row.
      if (continuation && !signal.aborted) takeChatContinuation(queryClient, continuation);
      // Only a successful GET advances this counter. Manual row updates keep
      // it intact, even if several reads finish within the same millisecond.
      return { ...list, readCount: (previous?.data?.readCount ?? 0) + 1 };
    },
    // Report offline reads instead of leaving History paused on its spinner.
    networkMode: "always",
    refetchOnReconnect: "always",
    refetchOnWindowFocus: "always",
    retry: false,
    staleTime: userId ? 1000 * 60 * 10 : 0,
    ...(!userId && { gcTime: 0 }),
  });

  const updateChats = useCallback((update: (chats: ChatSummary[]) => ChatSummary[], guestScope?: string | null) => {
    // One transcript cannot seed a missing list or verify guest ownership.
    const state = queryClient.getQueryState<ChatList>(queryKey);
    if (!state?.data || state.error instanceof ChatSessionChanged) return;
    if (!userId && (!guestScope || guestScope !== state.data.guestScope)) return;
    const chats = update(state.data.chats);
    if (chats !== state.data.chats) {
      queryClient.setQueryData<ChatList>(queryKey, { ...state.data, chats }, { updatedAt: state.dataUpdatedAt });
    }
  }, [queryClient, queryKey, userId]);

  const upsertChat = useCallback(
    (chat: ChatSummary, guestScope?: string | null) => {
      updateChats((current) => {
        const existingIndex = current.findIndex((item) => item.id === chat.id);
        if (existingIndex !== -1) {
          if (!newer(chat, current[existingIndex])) return current;
          const next = current.slice();
          next[existingIndex] = {
            ...next[existingIndex],
            ...chat,
          };
          return next;
        }
        return chat.modifiedAt ? current : [chat, ...current];
      }, guestScope);
      // A history lookup begun before a create or branch can return the old
      // list, even the initial empty result. Supersede just that lookup.
      if (!chat.modifiedAt && queryClient.getQueryState(queryKey)?.fetchStatus === "fetching") {
        void queryClient.cancelQueries({ queryKey });
        void queryClient.invalidateQueries({ queryKey });
      }
    },
    [queryClient, queryKey, updateChats],
  );

  const invalidate = useCallback(() => {
    queryClient.invalidateQueries({ queryKey });
  }, [queryClient, queryKey]);

  const createMutation = useMutation({
    networkMode: "always",
    mutationFn: async (
      { guestScope, ...variables }: CreateChatRequest & { guestScope?: string | null },
    ) => {
      const scope = userId ? await accountDraftScope(userId) : guestScope;
      if (!scope) throw new ChatSessionChanged();
      const response = await fetch("/api/web/chats", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-parrot-draft-scope": scope },
        body: JSON.stringify(variables),
        signal: AbortSignal.timeout(30_000),
      });
      if (response.status === 412) throw new ChatSessionChanged();
      if (!response.ok) {
        throw new Error("Failed to create chat session");
      }
      const [payload, { createChatResponseSchema }] = await Promise.all([
        response.json(),
        import("@/lib/api/contracts/chat"),
      ]);
      return createChatResponseSchema.parse(payload);
    },
  });

  // Do not queue actions on saved rows for a later reconnect. Use the
  // write receipt to update that row even if the next list read fails.
  const guest = query.data?.guestScope;
  const [readBeforeFailure, setReadBeforeFailure] = useState<number>();
  const captureGuest = () => guest;
  const confirmAction = (id: string, guestScope: string | null | undefined, rename: SavedChat | null) => {
    const owner = userId ? actorKey : guestScope ? `guest:${guestScope}` : null;
    const key = receiptKey(id);
    if (!owner || !queryClient.getQueryCache().find({ queryKey: key })?.getObserversCount()) return;
    queryClient.setQueryData<ChatReceipts>(key, receipts => {
      const previous = receipts?.[owner];
      if (rename && (previous === null || (previous && !newer(rename, previous)))) return receipts;
      return { ...receipts, [owner]: rename };
    });
  };
  // A write can finish between pages, before the next page knows its guest.
  // Keep each reader's pending check until that reader starts a new lookup.
  const pageGuest = guest ?? transcript?.guestScope;
  const pageOwner = userId ? actorKey : pageGuest ? `guest:${pageGuest}` : null;
  const { data: rejection } = useQuery<string | null>({
    queryKey: rejectionKey(pageOwner), queryFn: skipToken, gcTime: Infinity,
  });
  const checkingWrite = useRef<{ owner: string; id: string } | null>(null);
  const writeHistory = async (url: string, version: string, options: RequestInit) => {
    if (!version) throw new Error("Refresh history before changing this conversation");
    const scope = userId ? await accountDraftScope(userId) : guest;
    if (!scope) throw new ChatSessionChanged();
    const headers = new Headers(options.headers);
    headers.set("x-parrot-draft-scope", scope);
    headers.set("x-parrot-chat-version", version);
    const response = await fetch(url, { ...options, headers, signal: AbortSignal.timeout(15_000) });
    // Sign-in can transfer a guest chat after the scope check. The account
    // may also delete it before the guest's write reaches the database.
    if (response.status === 412 || (!userId && (response.status === 403 || response.status === 404))) {
      throw new HistoryOwnerChanged(userId ? actorKey : `guest:${scope}`);
    }
    if (response.status === 409) throw new ChatVersionChanged();
    return response;
  };
  const refreshAfterWrite = (error: Error | null, guestScope?: string | null) => {
    if (error instanceof HistoryOwnerChanged) {
      queryClient.setQueryData(rejectionKey(error.owner), crypto.randomUUID());
      return;
    }
    if (error instanceof ChatSessionChanged) return;
    // Capture the last good read before superseding any older request.
    if (error) setReadBeforeFailure(queryClient.getQueryData<ChatList>(queryKey)?.readCount);
    if (!guestScope) return invalidate();
    // Back may have opened a fresh guest page while the write was in flight.
    // Recheck the list through that page's own GET, never seed it from a receipt.
    for (const active of queryClient.getQueryCache().findAll({ queryKey: ["chat-list"], type: "active" })) {
      if (!String(active.queryKey[1]).startsWith("guest:")) continue;
      const list = queryClient.getQueryData<ChatList>(active.queryKey);
      const filter = { queryKey: active.queryKey, exact: true };
      if (!list && active.state.fetchStatus === "fetching") {
        // Invalidation alone would reuse the pre-write initial lookup.
        void queryClient.cancelQueries(filter);
      } else if (list?.guestScope !== guestScope) continue;
      void queryClient.invalidateQueries(filter);
    }
  };
  const renameMutation = useMutation({
    networkMode: "always",
    retry: false,
    onMutate: captureGuest,
    mutationFn: async ({ chatId, conversationName, version }: HistoryTarget & { conversationName: string }) => {
      const response = await writeHistory("/api/user-chats", version, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, conversationName }),
      });
      if (!response.ok) throw new Error("Failed to rename conversation");
      const chat = chatSummary.parse((await response.json()).chat);
      if (chat.id !== chatId) throw new Error("Could not confirm rename");
      return { chat };
    },
    onSuccess: ({ chat }, _, guestScope) => {
      confirmAction(chat.id, guestScope, chat);
      updateChats(current =>
        current.map(item => item.id === chat.id && !newer(item, chat) ? { ...item, ...chat } : item),
        guestScope);
    },
    onSettled: (_data, error, _variables, guestScope) => refreshAfterWrite(error, guestScope),
  });

  const deleteMutation = useMutation({
    networkMode: "always",
    retry: false,
    onMutate: captureGuest,
    mutationFn: async ({ chatId, version }: HistoryTarget) => {
      const params = new URLSearchParams({ chatId });
      const response = await writeHistory(`/api/user-chats?${params.toString()}`, version, { method: "DELETE" });
      const result = response.ok && await response.json();
      if (result?.success !== true || result.chatId !== chatId) {
        throw new Error("Failed to delete conversation");
      }
      return chatId;
    },
    onSuccess: (id, _, guestScope) => {
      confirmAction(id, guestScope, null);
      takeChatContinuation(queryClient, id);
      updateChats(current => current.filter(item => item.id !== id), guestScope);
    },
    onSettled: (_data, error, _variables, guestScope) => refreshAfterWrite(error, guestScope),
  });

  // A signed-in list can survive an outage. A guest cookie can change
  // between reads, so only show guest titles after a successful check.
  const changed = !!rejection || query.error instanceof ChatSessionChanged ||
    !!(guest && transcript?.guestScope && guest !== transcript.guestScope);
  // Mask the whole page immediately. Allow one automatic check before
  // requiring an explicit retry if the two reads still disagree.
  useEffect(() => {
    if (authLoading) {
      // A later rejection still needs its own check, even for the same owner.
      const checking = checkingWrite.current;
      if (checking) {
        checkingWrite.current = null;
        queryClient.setQueryData<string | null>(rejectionKey(checking.owner), id => id === checking.id ? null : id);
      }
      return;
    }
    if (!changed) {
      if (query.isSuccess && !query.isFetching && transcript !== null) checkingOwner.current = false;
      return;
    }
    let active = true;
    queueMicrotask(() => {
      if (!active || (checkingOwner.current && (!rejection || rejection === checkingWrite.current?.id))) return;
      if (pageOwner && rejection) checkingWrite.current = { owner: pageOwner, id: rejection };
      checkingOwner.current = true;
      reverify();
    });
    return () => { active = false; };
  }, [authLoading, changed, pageOwner, query.isSuccess, query.isFetching, queryClient, rejection, transcript, reverify]);
  const verified = !authLoading && !changed && (userId || (query.data?.guestScope && !query.failureCount && query.isSuccess && query.fetchStatus === "idle"));
  const saved = verified && query.data;
  const receipt = pageOwner && !authLoading && !changed && (transcript?.guestScope || verified)
    ? receipts?.[pageOwner] : undefined;
  // The transcript verifies its own guest scope. A newer confirmed title
  // for that exact chat remains usable even while the guest list is hidden.
  const active = transcript && receipt?.id === transcript.id && newer(receipt, transcript) ? receipt : transcript;
  const summary = transcript && !changed && !authLoading && query.data?.guestScope === transcript.guestScope
    ? query.data.chats.find(item => item.id === transcript.id) : undefined;
  // Reconcile before filtering or announcing a count. Waiting for the cache
  // update below could briefly report no matches for the newer title.
  const current = summary && active && newer(active, summary)
    ? { ...summary, conversationName: active.conversationName, modifiedAt: active.modifiedAt }
    : summary;
  const title = (current ?? active)?.conversationName;
  const chats = !saved ? [] : current && current !== summary
    ? saved.chats.map(item => item === summary ? current : item)
    : saved.chats;
  // Either read can finish first. Only add an absent row to an existing
  // stale list for the continuation that opened this exact transcript.
  useEffect(() => {
    if (!transcript || !active || changed || authLoading) return;
    const { id, conversationName, modifiedAt } = active;
    const { startedViaMcp } = transcript;
    const row = { id, startedViaMcp, conversationName, modifiedAt };
    if (saved && summary && newer(active, summary)) upsertChat(row, transcript.guestScope);
    if (userId && !query.isPending && !query.isFetching && takeChatContinuation(queryClient, id) && !summary && query.failureCount) {
      updateChats(current => current.some(item => item.id === id) ? current : [row, ...current]);
    }
  }, [transcript, active, saved, summary, upsertChat, authLoading, changed, userId, query.isPending, query.isFetching, query.failureCount, queryClient, updateChats]);

  // Keep filters typed during the first lookup. A later guest change
  // remounts the sidebar so old dialogs and late notices stay behind.
  const [sidebar, setSidebar] = useState({ guest, key: guestKey });
  if (guest && guest !== sidebar.guest) setSidebar({ guest, key: sidebar.guest ? guest : guestKey });
  // Manual cache writes (e.g. after deleting a chat) clear isError even
  // though the last list read still failed. Only a fetch resets failureCount.
  const stale = query.isStale;
  const history: ChatHistory = {
    status: authLoading || query.isFetching ? saved ? "refreshing" : "loading"
      : query.failureCount || query.isPaused ? saved ? "stale" : "error"
      : "ready",
    ownerKey: changed ? "changed" : userId ? actorKey : sidebar.key,
    searchOwner: !verified ? null : userId ? actorKey : `guest:${guest}`,
    transcriptOwner: !authLoading && !changed && !guest && transcript?.guestScope ? `guest:${transcript.guestScope}` : null,
    checkedAfterFailure: readBeforeFailure !== undefined && (query.data?.readCount ?? 0) > readBeforeFailure,
    refreshIfStale: () => {
      if (userId && (stale || !navigator.onLine)) void query.refetch({ cancelRefetch: false });
    },
    retry: () => {
      if (changed) return reverify();
      void query.refetch({ cancelRefetch: false });
    },
  };
  return {
    history,
    deleted: receipt === null,
    checkingOwner,
    ownerChanged: changed,
    chats,
    guestScope: verified ? query.data?.guestScope : null,
    isLoading: query.isPending || (!verified && query.isFetching),
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
    status: query.status,
    upsertChat,
    title,
    invalidate,
    createChat: createMutation,
    renameChat: renameMutation,
    deleteChat: deleteMutation,
  };
}
