"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import type { CreateChatRequest } from "@/lib/api/contracts/chat";
import { accountDraftScope } from "@/lib/question-draft";

export class ChatSessionChanged extends Error {}

export type ChatSummary = {
  id: string;
  conversationName: string;
  modifiedAt: string;
  startedViaMcp?: boolean;
};

type ChatList = { chats: ChatSummary[]; guestScope: string | null };

async function loadChats(): Promise<ChatList> {
  const response = await fetch("/api/user-chats");
  if (!response.ok) {
    throw new Error("Failed to load chats");
  }
  const json = (await response.json()) as { chats?: ChatSummary[] };
  return {
    chats: Array.isArray(json.chats) ? json.chats : [],
    guestScope: response.headers.get("x-parrot-guest-scope"),
  };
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

  return { suspended: Boolean(restoration), reverify, retrySession: restoration === "failed" ? reverify : undefined };
}

export function useChatList(userId?: string, authLoading = false) {
  // A new mount cannot know whether the opaque guest cookie has changed.
  // Never seed its sidebar from another mount's anonymous cache.
  const [guestKey] = useState(() => `guest:${crypto.randomUUID()}`);
  const actorKey = userId ? `account:${userId}` : guestKey;
  const queryClient = useQueryClient();
  const queryKey = useMemo(() => ["chat-list", actorKey], [actorKey]);

  const query = useQuery({
    queryKey,
    enabled: !authLoading,
    queryFn: () => loadChats(),
    staleTime: userId ? 1000 * 60 * 10 : 0,
    ...(!userId && { gcTime: 0 }),
  });

  const updateChats = useCallback((update: (chats: ChatSummary[]) => ChatSummary[]) => {
    // A transcript upsert is not proof of sidebar ownership. A manual
    // setQueryData would also turn a failed refetch back into a success.
    if (!userId) {
      const state = queryClient.getQueryState<ChatList>(queryKey);
      if (state?.status !== "success" || state.fetchStatus !== "idle" || !state.data?.guestScope) return;
    }
    queryClient.setQueryData<ChatList>(queryKey, (current) => ({
      guestScope: current?.guestScope ?? null,
      chats: update(current?.chats ?? []),
    }));
  }, [queryClient, queryKey, userId]);

  const upsertChat = useCallback(
    (
      chat: Omit<ChatSummary, "modifiedAt"> &
        Partial<Pick<ChatSummary, "modifiedAt">>,
    ) => {
      updateChats((current) => {
        const existingIndex = current.findIndex((item) => item.id === chat.id);
        if (existingIndex !== -1) {
          const next = current.slice();
          next[existingIndex] = {
            ...next[existingIndex],
            ...chat,
            modifiedAt: chat.modifiedAt ?? new Date().toISOString(),
          };
          return next;
        }
        return [
          {
            ...chat,
            modifiedAt: chat.modifiedAt ?? new Date().toISOString(),
          },
          ...current,
        ];
      });
    },
    [updateChats],
  );

  const removeChat = useCallback(
    (chatId: string) => {
      updateChats((current) =>
        current.filter((chat) => chat.id !== chatId),
      );
    },
    [updateChats],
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

  const optimisticUpdate = async (update: (chats: ChatSummary[]) => ChatSummary[]) => {
    const previous = queryClient.getQueryData<ChatList>(queryKey);
    await queryClient.cancelQueries({ queryKey });
    if (!previous || previous !== queryClient.getQueryData(queryKey)) return;
    updateChats(update);
    const optimistic = queryClient.getQueryData(queryKey);
    return () => {
      // Never roll a previous owner's list over a fresh verification.
      if (optimistic === queryClient.getQueryData(queryKey)) queryClient.setQueryData(queryKey, previous);
    };
  };

  const renameMutation = useMutation({
    mutationFn: async ({
      chatId,
      conversationName,
    }: {
      chatId: string;
      conversationName: string;
    }) => {
      const response = await fetch("/api/user-chats", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, conversationName }),
      });
      if (!response.ok) throw new Error("Failed to rename conversation");
      return (await response.json()) as { chat: ChatSummary };
    },
    onMutate: ({ chatId, conversationName }) => optimisticUpdate((current) =>
      current.map((chat) =>
        chat.id === chatId
          ? { ...chat, conversationName, modifiedAt: new Date().toISOString() }
          : chat,
      ),
    ),
    onError: (_error, _variables, rollback) => rollback?.(),
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });

  const deleteMutation = useMutation({
    mutationFn: async (chatId: string) => {
      const params = new URLSearchParams({ chatId });
      const response = await fetch(`/api/user-chats?${params.toString()}`, {
        method: "DELETE",
      });
      if (!response.ok) throw new Error("Failed to delete conversation");
      return chatId;
    },
    onMutate: (chatId) => optimisticUpdate(current => current.filter(chat => chat.id !== chatId)),
    onError: (_error, _chatId, rollback) => rollback?.(),
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });

  // Stale data stays "successful" through background attempts, pauses and retries.
  const verified = Boolean(userId) || (query.data?.guestScope && query.isSuccess && query.fetchStatus === "idle");
  return {
    chats: verified ? query.data?.chats ?? [] : [],
    guestScope: verified ? query.data?.guestScope : null,
    isLoading: query.isPending || (!verified && query.isFetching),
    isError: query.isError,
    error: query.error,
    refetch: query.refetch,
    status: query.status,
    upsertChat,
    removeChat,
    invalidate,
    createChat: createMutation,
    renameChat: renameMutation,
    deleteChat: deleteMutation,
  };
}
