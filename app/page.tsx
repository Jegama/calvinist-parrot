"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import Image from "next/image";
import { useRouter } from "next/navigation";

import {
  ChatComposer,
  LANDING_CHAT_DISCLAIMER,
} from "@/components/chat/chat-composer";
import { ChatShell } from "@/components/chat/chat-shell";
import { ChatSessionCheck } from "@/components/chat/chat-session-check";
import { ChatShortcuts } from "@/components/chat/chat-shortcuts";
import { SuggestedQuestions } from "@/components/chat/suggested-questions";
import { useAuth } from "@/hooks/use-auth";
import { ChatSessionChanged, useChatList, useChatSession } from "@/hooks/use-chat-list";
import { useQuestionDraft } from "@/hooks/use-question-draft";
import { getChatResponseSchema } from "@/lib/api/contracts/chat";
import { canAutoSend, questionDraftKey, savedQuestion, type QuestionAttempt } from "@/lib/question-draft";

export default function MainChatPage() {
  const { user, loading } = useAuth();
  const session = useChatSession();
  return <NewChat key={user ? `user:${user.$id}` : "guest"} userId={user?.$id} loading={loading} {...session} />;
}

function NewChat({ userId, loading, suspended, retrySession, reverify, confirm }: { userId?: string; loading: boolean } & ReturnType<typeof useChatSession>) {
  const router = useRouter();
  const { refresh, draftGeneration } = useAuth();
  const queryClient = useQueryClient();
  const [sessionChanged, setSessionChanged] = useState(false);
  const {
    chats, history, ownerChanged, guestScope, isLoading, createChat, upsertChat, renameChat, deleteChat,
  } = useChatList(userId, loading || sessionChanged || suspended, reverify);

  const key = loading || sessionChanged || suspended || ownerChanged ? null : questionDraftKey(userId, guestScope, undefined, draftGeneration);
  const { restore, begin, settle, status, setStatus, composer, attempt } = useQuestionDraft(suspended);
  const [restoredKey, setRestoredKey] = useState<string | null>(null);
  const [savedChat, setSavedChat] = useState<{ key: string; id: string; href: string } | null>(null);
  const ready = key !== null && key === restoredKey;
  const unavailable = !key && !loading && !isLoading;
  const active = useRef<AbortController | null>(null);

  const open = useCallback((pending: QuestionAttempt, messageId?: string, conversationName = "New Conversation") => {
    const saved = settle(pending, "saved");
    if (!saved || !key) return;
    upsertChat({ id: pending.clientId, conversationName }, guestScope);
    const query = messageId ? `?autoSendMessageId=${encodeURIComponent(messageId)}` : "";
    const href = `/${pending.clientId}${query}`;
    if (saved.memoryOnly) {
      // Leaving would unmount the only copy of the next question.
      setSavedChat({ key, href, id: pending.clientId });
    } else {
      router.push(href);
    }
  }, [guestScope, key, router, settle, upsertChat]);

  const check = useCallback(async (pending: QuestionAttempt) => {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setStatus("checking");
    try {
      const response = await fetch(`/api/web/chats/${pending.clientId}`, {
        cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
      });
      if (controller.signal.aborted) return;
      if (response.status === 404) {
        settle(pending, "missing");
        return;
      }
      if (response.ok) {
        const data = getChatResponseSchema.parse(await response.json());
        if (controller.signal.aborted) return;
        const message = savedQuestion(data.messages, pending);
        if (message && data.chat.id === pending.clientId) {
          const autoSend = !response.headers.has("x-parrot-active-request") && canAutoSend(data.messages, message);
          open(pending, autoSend ? message.id : undefined, data.chat.conversationName);
          return;
        }
      }
      settle(pending, "unknown");
    } catch {
      if (!controller.signal.aborted) settle(pending, "unknown");
    } finally {
      if (active.current === controller) active.current = null;
    }
  }, [open, setStatus, settle]);

  useEffect(() => () => {
    active.current?.abort();
    active.current = null;
  }, []);

  useEffect(() => {
    if (suspended) {
      active.current?.abort();
      active.current = null;
      setRestoredKey(null);
      return;
    }
    // Hide the form during a background check without discarding in-memory
    // edits or cancelling a pending creation unless the verified owner changed.
    if (!key || key === restoredKey) return;
    active.current?.abort();
    active.current = null;
    const pending = restore(key);
    setRestoredKey(key);
    if (pending) void check(pending);
  }, [check, key, restore, restoredKey, suspended]);

  const checkSession = async () => {
    if (sessionChanged) await confirm();
    else await refresh();
    setSessionChanged(false);
  };

  const handleStartNewChat = () => {
    if (!ready || active.current || createChat.isPending) return;
    const pending = begin();
    if (!pending) return;
    const controller = new AbortController();
    active.current = controller;
    const recheck = () => {
      if (controller.signal.aborted) return;
      active.current = null;
      void check(pending);
    };
    createChat.mutate(
      { initialQuestion: pending.text.trim(), clientChatId: pending.clientId, requestId: pending.requestId, guestScope },
      {
        onSuccess: ({ chatId, messageId, requestId }) => {
          if (controller.signal.aborted) return;
          if (chatId !== pending.clientId || requestId !== pending.requestId) return recheck();
          active.current = null;
          open(pending, messageId);
        },
        onError: error => {
          if (controller.signal.aborted) return;
          if (!(error instanceof ChatSessionChanged)) return recheck();
          active.current = null;
          settle(pending, "missing");
          setSessionChanged(true);
          // Reverify immediately so client navigation cannot reopen the
          // previous account's history or draft before the user checks again.
          queryClient.removeQueries({ queryKey: ["chat-list"] });
          void confirm();
        },
      },
    );
  };

  if (suspended) return <ChatSessionCheck retry={retrySession && (() => {
    setSessionChanged(false);
    void retrySession();
  })} />;
  if (ownerChanged) return <ChatSessionCheck retry={reverify} />;
  return (
    <ChatShell
      chats={chats}
      history={sessionChanged && !loading ? { ...history, status: "error", retry: checkSession } : history}
      title="New chat"
      onDeleted={id => setSavedChat(current => current?.id === id ? null : current)}
      onDelete={(chatId, version) =>
        deleteChat.mutateAsync({ chatId, version }).then(() => undefined)
      }
      onRename={(chatId, conversationName, version) =>
        renameChat.mutateAsync({ chatId, conversationName, version }).then(() => undefined)
      }
      contentClassName="overflow-y-auto"
    >
      <div className="mx-auto flex min-h-full w-full max-w-4xl flex-col px-4 pb-5 pt-5 sm:px-6 sm:pb-6 sm:pt-8 lg:justify-center lg:py-12">
        <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col landscape:flex-none lg:flex-none">
          <header className="mb-6 text-center">
            <Image
              src="/Logo.png"
              alt=""
              width={88}
              height={88}
              priority
              className="mx-auto mb-3 hidden h-20 w-20 min-[390px]:block sm:h-24 sm:w-24"
            />
            <h2 className="font-serif text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
              Calvinist Parrot
            </h2>
            <p className="mt-2 text-muted-foreground">
              What theological question do you have?
            </p>
          </header>

          {ready && savedChat?.key === key && (
            <p role="status" className="mb-3 text-sm text-foreground">
              Your first question was saved. Your new draft is still here.{" "}
              <a className="font-medium underline underline-offset-4" href={savedChat.href} target="_blank" rel="noopener noreferrer">
                Open the saved chat in a new tab
              </a>
            </p>
          )}
          <ChatComposer
            {...(ready ? composer : {
              value: "", onChange: () => {},
              error: sessionChanged ? "Your session changed. Check it before starting a chat."
                : unavailable ? "We couldn’t verify your guest session." : undefined,
            })}
            isLoading={!ready}
            onCheck={unavailable || (sessionChanged && !loading) ? checkSession
              : ready && status === "unknown" && attempt ? () => void check(attempt) : undefined}
            onSubmit={handleStartNewChat}
            placeholder="Enter your question here..."
            submitLabel="Start Chat"
            layout="stacked"
            size="hero"
            disclaimer={LANDING_CHAT_DISCLAIMER}
            autoFocus
          />

          {ready && (
            <div className="mt-5">
              <SuggestedQuestions onSelect={composer.onChange} />
            </div>
          )}
          <div className="mt-auto pt-6 lg:hidden landscape:hidden">
            <ChatShortcuts />
          </div>
        </div>
      </div>
    </ChatShell>
  );
}
