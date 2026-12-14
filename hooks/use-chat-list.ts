"use client";

import { useCallback, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
    onMutate: async ({ chatId, conversationName }) => {
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<ChatList>(queryKey);
      updateChats((current) =>
        current.map((chat) =>
          chat.id === chatId
            ? { ...chat, conversationName, modifiedAt: new Date().toISOString() }
            : chat,
        ),
      );
      return { previous };
    },
    onError: (_error, _variables, context) => {
      if (context?.previous) queryClient.setQueryData(queryKey, context.previous);
    },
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
    onMutate: async (chatId) => {
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<ChatList>(queryKey);
      updateChats((current) =>
        current.filter((chat) => chat.id !== chatId),
      );
      return { previous };
    },
    onError: (_error, _chatId, context) => {
      if (context?.previous) queryClient.setQueryData(queryKey, context.previous);
    },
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
