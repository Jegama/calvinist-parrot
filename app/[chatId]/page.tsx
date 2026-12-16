"use client";

import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ArrowDown, Undo2 } from "lucide-react";

import { ChatComposer } from "@/components/chat/chat-composer";
import { ChatShell } from "@/components/chat/chat-shell";
import { ResponseList, ResponseRail } from "@/components/chat/response-navigation";
import { useTranscriptPosition } from "@/components/chat/use-transcript-position";
import styles from "@/components/chat/thread.module.css";
import { ChatSessionCheck } from "@/components/chat/chat-session-check";
import { ChatTurn } from "@/components/chat/chat-turn";
import { DenominationContextMenu } from "@/components/chat/denomination-context-menu";
import { EditMessageDialog } from "@/components/chat/edit-message-dialog";
import { ShareConversationButton } from "@/components/chat/share-conversation-button";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useHeaderConfig } from "@/components/providers/header-config-provider";
import { useAuth } from "@/hooks/use-auth";
import { useChatList, useChatSession } from "@/hooks/use-chat-list";
import { useQuestionDraft } from "@/hooks/use-question-draft";
import { accountDraftScope, canAutoSend, questionDraftKey, savedQuestion } from "@/lib/question-draft";
import {
  groupChatMessagesIntoTurns,
  type ChatMessageRecord,
  type ChatTurn as ChatTurnType,
} from "@/lib/chat-turns";
import {
  chatStreamEventSchema,
  getChatResponseSchema,
  type ChatStreamEvent,
  type GetChatResponse,
} from "@/lib/api/contracts/chat";
import { mcpConversationRefSchema } from "@/lib/mcp/ownership";

const TOOL_PROGRESS_TITLES: Record<string, string> = {
  "Theological Research": "Gathering supporting sources",
  "CCEL Retrieval": "Consulting classic works",
  "Memory Recall": "Recalling past context",
  "Bible Commentary": "Retrieving commentaries",
  "Cross References": "Finding cross-references",
  "Web Search": "Searching the web",
  supplementalArticleSearch: "Gathering supporting sources",
  ccelRetrieval: "Consulting classic works",
  userMemoryRecall: "Recalling past context",
  BibleCommentary: "Retrieving commentaries",
  bibleCrossReferences: "Finding cross-references",
  generalSearch: "Searching the web",
  lookup_verse: "Looking up verse",
  word_study: "Analyzing word",
  get_cross_references: "Finding cross-references",
  get_study_notes: "Retrieving study notes",
  search_lexicon: "Searching lexicon",
  parse_morphology: "Parsing morphology",
  explore_genealogy: "Exploring genealogy",
  explore_person_events: "Exploring person",
  explore_place: "Exploring place",
  find_connection: "Finding connections",
  find_similar_passages: "Finding similar passages",
  get_ane_context: "Getting ancient context",
  get_bible_dictionary: "Looking up dictionary",
  get_key_terms: "Getting key terms",
  graph_enriched_search: "Searching knowledge graph",
  lookup_name: "Looking up name",
  people_in_passage: "Finding people in passage",
  search_by_strongs: "Searching by Strong's number",
};

type Chat = GetChatResponse["chat"] & { startedViaMcp: boolean; guestScope: string | null };

type ActiveReply = { requestId: string; generation: string | null };

type SendOptions = {
  message?: string;
  requestId?: string;
  messageId?: string;
  isAutoTrigger?: boolean;
  retry?: boolean;
};

function ChatPageContent({ suspended, retrySession, reverify }: ReturnType<typeof useChatSession>) {
  const params = useParams() as { chatId: string };
  const searchParams = useSearchParams();
  const router = useRouter();
  const { user, loading, draftGeneration } = useAuth();
  const accountId = user?.$id;
  const authLoading = loading || suspended;
  const { setConfig: setHeaderConfig } = useHeaderConfig();
  const [chat, setChat] = useState<Chat | null>(null);
  const {
    chats,
    history,
    checkingOwner,
    ownerChanged,
    deleted,
    title,
    invalidate: invalidateChatList,
    upsertChat,
    renameChat,
    deleteChat,
  } = useChatList(accountId, authLoading, reverify, chat, params.chatId);
  const { restore, settle, begin, composer, setStatus, status, attempt: pending } = useQuestionDraft(suspended);

  const closing = deleted && !authLoading && !ownerChanged;
  useEffect(() => {
    if (closing) router.push("/");
  }, [closing, router]);

  const summary = chats.find(item => item.id === params.chatId);
  const readOnly = chat?.id === params.chatId
    ? chat.startedViaMcp
    : summary?.startedViaMcp;
  const canWrite = !authLoading && !ownerChanged && !deleted && chat?.id === params.chatId && !chat.startedViaMcp && Boolean(accountId || chat.guestScope);
  const [replyTarget, setReplyTarget] = useState<{ messageId: string; operation: string } | null>(null);
  const pendingVisibility = useRef<{ chatId: string; operation: string } | null>(null);

  const onReplyVisible = useCallback((operation: string) => {
    const chatId = params.chatId;
    const pending = { chatId, operation };
    pendingVisibility.current = pending;
    void fetch(`/api/web/chats/${encodeURIComponent(chatId)}/reply-visible`, {
      method: "POST", keepalive: true, headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ operation }),
    }).then(response => {
      if (response.ok && pendingVisibility.current === pending) pendingVisibility.current = null;
    }).catch(() => { /* Include the observation with the next website turn. */ });
  }, [params.chatId]);

  const [messages, setMessages] = useState<ChatMessageRecord[]>([]);
  const [pageError, setPageError] = useState("");
  const [refreshError, setRefreshError] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isStreaming, setIsStreaming] = useState(false);
  const [startingReply, setStartingReply] = useState(false);
  const [remoteReply, setRemoteReply] = useState<ActiveReply | null>(null);
  const busy = isStreaming || startingReply || Boolean(remoteReply);
  const [progress, setProgress] = useState<{
    title: string;
    content: string;
  } | null>(null);
  const [editingMessage, setEditingMessage] =
    useState<(ChatMessageRecord & { draft?: string }) | null>(null);
  const rejectedEdit = useRef<{ scope: string; messageId: string; text: string } | null>(null);

  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const activeRequestRef = useRef<ActiveReply | null>(null);
  const stopControllerRef = useRef<AbortController | null>(null);
  const fetchControllerRef = useRef<AbortController | null>(null);
  const branchController = useRef<AbortController | null>(null);
  const fetchRetryTimeoutRef = useRef<number | null>(null);
  const isFetchingRef = useRef(false);
  const composerContainer = useRef<HTMLDivElement>(null);
  const autoSentMessageIdRef = useRef<string | null>(null);

  const autoSendMessageId = searchParams.get("autoSendMessageId");
  const turns = useMemo(
    () => groupChatMessagesIntoTurns(messages),
    [messages],
  );

  const showingChat = !suspended && !ownerChanged && !closing;
  const reading = useTranscriptPosition(messagesContainerRef, turns, showingChat);
  const responses = useMemo(() => turns.flatMap(turn => turn.assistant ?? []), [turns]);
  const navigation = { responses, current: reading.current, transcript: messagesContainerRef, showResponse: reading.showResponse };

  const fetchChat = useCallback(
    async (attempt = 0, background = false) => {
      if (isFetchingRef.current) return;
      isFetchingRef.current = true;
      const fetchController = new AbortController();
      fetchControllerRef.current = fetchController;
      try {
        const response = await fetch(
          `/api/web/chats/${encodeURIComponent(params.chatId)}`,
          { cache: "no-store", signal: AbortSignal.any([fetchController.signal, AbortSignal.timeout(15_000)]) },
        );
        if (!response.ok) {
          if (!background && response.status === 404 && attempt < 4) {
            fetchRetryTimeoutRef.current = window.setTimeout(() => {
              void fetchChat(attempt + 1);
            }, 150 * 2 ** attempt);
            return;
          }
          // Unknown single-segment URLs also match this route. Allow a newly
          // created conversation its normal retry window before showing a 404.
          if (response.status === 400 || response.status === 404) throw new Error("We couldn’t find this page.");
          if (response.status === 403) {
            throw new Error("You do not have access to this conversation.");
          }
          throw new Error("We could not load this conversation.");
        }

        const data = getChatResponseSchema.parse(await response.json());
        if (fetchController.signal.aborted) return;
        if (data.chat.id !== params.chatId) throw new Error("We could not verify this conversation.");
        const origin = response.headers.get("X-Parrot-Chat-Origin");
        // Older servers omit the header. Treat an MCP reference as read-only until upgraded.
        const startedViaMcp = origin === "mcp" || (origin === null && mcpConversationRefSchema.safeParse(data.chat.id).success);
        const guestScope = response.headers.get("x-parrot-guest-scope");
        if (!startedViaMcp) {
          // Login can transfer a guest chat while another tab is open. Do
          // not bind the editor to an actor different from this transcript.
          if (accountId ? Boolean(guestScope) : !guestScope) {
            // A background read follows a previously usable transcript.
            // A new transfer must suspend it even if History is still down.
            if (!background && checkingOwner.current) throw new Error("We couldn’t verify this chat session.");
            checkingOwner.current = true;
            void reverify();
            return;
          }
          const scope = questionDraftKey(accountId, guestScope, data.chat.id, draftGeneration);
          const edit = rejectedEdit.current;
          rejectedEdit.current = null;
          if (edit && edit.scope === scope) {
            const source = data.messages.find(row => row.sender === "user" && row.id === edit.messageId);
            if (source) setEditingMessage({ ...source, draft: edit.text });
          }
          const submission = restore(scope);
          if (submission) {
            settle(submission, savedQuestion(data.messages, submission) ? "saved" : "missing");
          }
        }
        const activeId = response.headers.get("x-parrot-active-request");
        const generation = response.headers.get("x-parrot-generation");
        const active = activeId && data.messages.find(row =>
          row.sender === "user" && row.requestId && encodeURIComponent(row.requestId) === activeId);
        setRemoteReply(active && active.requestId && generation ? { requestId: active.requestId, generation } : null);
        const messageId = response.headers.get("x-parrot-reply-target");
        const operation = response.headers.get("x-parrot-reply-operation");
        setReplyTarget(messageId && operation ? { messageId, operation } : null);
        setChat({ ...data.chat, startedViaMcp, guestScope });
        setMessages(Array.isArray(data.messages) ? data.messages : []);
        setPageError("");
        setRefreshError(false);
        setIsLoading(false);
      } catch (error) {
        if (fetchController.signal.aborted) return;
        if (background) {
          setRefreshError(true);
          return false;
        }
        console.error("Error fetching chat:", error);
        setPageError(
          error instanceof Error
            ? error.message
            : "We could not load this conversation.",
        );
        setIsLoading(false);
      } finally {
        if (fetchControllerRef.current === fetchController) {
          fetchControllerRef.current = null;
          isFetchingRef.current = false;
        }
      }
    },
    [accountId, checkingOwner, draftGeneration, params.chatId, restore, reverify, settle],
  );

  useEffect(() => {
    fetchControllerRef.current?.abort();
    if (fetchRetryTimeoutRef.current !== null) {
      window.clearTimeout(fetchRetryTimeoutRef.current);
      fetchRetryTimeoutRef.current = null;
    }
    isFetchingRef.current = false;
    setChat(null);
    setEditingMessage(null);
    setReplyTarget(null);
    pendingVisibility.current = null;
    setMessages([]);
    setPageError("");
    setRefreshError(false);
    setIsLoading(true);
    setIsStreaming(false);
    setStartingReply(false);
    setRemoteReply(null);
    setProgress(null);
    autoSentMessageIdRef.current = null;
    if (!authLoading) void fetchChat();

    return () => {
      branchController.current?.abort();
      branchController.current = null;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      activeRequestRef.current = null;
      stopControllerRef.current?.abort();
      stopControllerRef.current = null;
      fetchControllerRef.current?.abort();
      fetchControllerRef.current = null;
      isFetchingRef.current = false;
      if (fetchRetryTimeoutRef.current !== null) {
        window.clearTimeout(fetchRetryTimeoutRef.current);
        fetchRetryTimeoutRef.current = null;
      }
    };
  }, [authLoading, fetchChat, params.chatId]);

  useEffect(() => {
    const container = messagesContainerRef.current;
    if (!container) return;

    setHeaderConfig({ scrollContainer: container });
    return () => setHeaderConfig({ scrollContainer: null });
  }, [setHeaderConfig, showingChat]);

  // After a reload, another worker may still be finishing this reply.
  // Poll only while the server reports a live generation.
  useEffect(() => {
    if (!remoteReply) return;
    const timer = window.setInterval(() => { void fetchChat(0, true); }, 5_000);
    return () => window.clearInterval(timer);
  }, [fetchChat, remoteReply]);

  const checkSend = useCallback(async () => {
    if (!pending || isFetchingRef.current) return;
    setStatus("checking");
    if (await fetchChat(0, true) === false) settle(pending, "unknown");
  }, [fetchChat, pending, setStatus, settle]);

  const handleSendMessage = useCallback(
    async (options: SendOptions = {}) => {
      if (!canWrite || busy || abortControllerRef.current || isFetchingRef.current) return;
      const submission = options.isAutoTrigger ? undefined : begin();
      const outgoingMessage = (submission?.text ?? options.message ?? "").trim();
      if (!outgoingMessage) return;

      const requestId = submission?.requestId ?? options.requestId ?? crypto.randomUUID();
      const messageId = submission?.clientId ?? options.messageId ?? crypto.randomUUID();
      const controller = new AbortController();
      abortControllerRef.current = controller;
      setRefreshError(false);
      if (!submission) setStartingReply(true);
      setProgress({
        title: options.retry ? "Retrying your answer" : "Preparing your answer",
        content: "Thinking through your question to give a clear reply.",
      });

      if (options.retry) {
        setMessages((current) =>
          current.filter(
            (existing) =>
              existing.requestId !== requestId ||
              ![
                "tool_summary",
                "system_error",
                "system_stopped",
                "parrot",
              ].includes(existing.sender),
          ),
        );
      }

      let acknowledged = !submission;
      let completed = false;
      let failed = false;
      const timeout = window.setTimeout(() => controller.abort(), 30_000);
      try {
        const scope = accountId ? await accountDraftScope(accountId) : chat?.guestScope;
        if (!scope || controller.signal.aborted) return;
        const response = await fetch(
          `/api/web/chats/${encodeURIComponent(params.chatId)}/messages`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-parrot-draft-scope": scope,
              ...(pendingVisibility.current?.chatId === params.chatId && {
                "x-parrot-visible-operation": pendingVisibility.current.operation,
              }),
            },
            signal: controller.signal,
            body: JSON.stringify({
              message: outgoingMessage,
              requestId,
              messageId,
              isAutoTrigger: options.isAutoTrigger,
              retry: options.retry,
            }),
          },
        );

        window.clearTimeout(timeout);
        if (controller.signal.aborted) return;
        if (response.status === 412) {
          // The question was rejected before persistence. Do not reconcile
          // against a different owner's transcript in the finally block.
          abortControllerRef.current = null;
          if (submission) settle(submission, "missing");
          void reverify();
          return;
        }
        if (!response.ok || !response.body ||
          response.headers.get("Content-Type")?.split(";")[0].trim() !== "application/x-ndjson") {
          return; // Even a 500 can follow a committed question. Reconcile below.
        }

        activeRequestRef.current = { requestId, generation: response.headers.get("x-parrot-generation") };
        setStartingReply(false);
        setIsStreaming(true);
        if (submission) {
          // The website endpoint starts the NDJSON response only after the
          // transaction has persisted the question for this requestId.
          acknowledged = true;
          settle(submission, "saved");
          setMessages(current => [...current, {
            id: messageId, sender: "user", content: outgoingMessage,
            requestId, timestamp: new Date().toISOString(),
          }]);
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder("utf-8");
        let buffer = "";

        const appendAssistantToken = (
          eventRequestId: string,
          token: string,
          sender = "parrot",
        ) => {
          if (!token) return;
          setMessages((current) => {
            const existingIndex = current.findIndex(
              (existing) =>
                existing.requestId === eventRequestId &&
                existing.sender === sender,
            );
            if (existingIndex < 0) {
              return [
                ...current,
                {
                  id: `stream:${eventRequestId}:${sender}`,
                  sender,
                  content: token,
                  requestId: eventRequestId,
                  timestamp: new Date().toISOString(),
                },
              ];
            }
            const next = current.slice();
            next[existingIndex] = {
              ...next[existingIndex],
              content: next[existingIndex].content + token,
            };
            return next;
          });
        };

        const processEvent = (data: ChatStreamEvent) => {
          const eventRequestId = data.requestId;
          switch (data.type) {
            case "progress":
              setProgress({ title: data.title, content: data.content });
              break;
            case "tool_progress":
              setProgress({
                title:
                  TOOL_PROGRESS_TITLES[data.toolName] ||
                  "Working on your answer",
                content: data.message,
              });
              break;
            case "tool_summary":
              setMessages((current) => [
                ...current,
                {
                  id: crypto.randomUUID(),
                  sender: "tool_summary",
                  toolName: data.toolName,
                  content: data.content,
                  requestId: eventRequestId,
                  timestamp: new Date().toISOString(),
                },
              ]);
              break;
            case "parrot":
              appendAssistantToken(eventRequestId, data.content);
              break;
            case "error":
              // The server can still emit "done" after an in-band error.
              failed = true;
              setProgress(null);
              break;
            case "conversationNameUpdated":
              // This event has no revision and can arrive after a rename.
              // The reads at stream completion supply the dated title.
              break;
            case "done":
              completed = true;
              break;
          }
        };

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) {
            if (!line.trim()) continue;
            try {
              processEvent(chatStreamEventSchema.parse(JSON.parse(line)));
            } catch (error) {
              console.error("Failed to parse chat event:", error);
            }
          }
        }

        if (buffer.trim()) {
          try {
            processEvent(chatStreamEventSchema.parse(JSON.parse(buffer)));
          } catch (error) {
            console.error("Failed to parse final chat event:", error);
          }
        }
      } catch {
        // A transport failure cannot tell us which rows reached the server.
      } finally {
        window.clearTimeout(timeout);
        if (abortControllerRef.current === controller) {
          if (!acknowledged) setStatus("checking");
          if (!completed || failed) {
            // Never mistake locally streamed tokens for a saved answer.
            setMessages(current => current.filter(row =>
              row.requestId !== requestId || row.sender !== "parrot"));
          }
          const refreshed = await fetchChat(0, true);
          if (refreshed === false && submission && !acknowledged) {
            settle(submission, "unknown");
          }
          if (abortControllerRef.current === controller) {
            invalidateChatList();
            abortControllerRef.current = null;
            activeRequestRef.current = null;
            setProgress(null);
            setStartingReply(false);
            setIsStreaming(false);
          }
        }
      }
    },
    [accountId, begin, busy, canWrite, chat?.guestScope, fetchChat, invalidateChatList, params.chatId, reverify, setStatus, settle],
  );

  useEffect(() => {
    if (
      !autoSendMessageId ||
      !canWrite ||
      isLoading ||
      isStreaming ||
      startingReply ||
      autoSentMessageIdRef.current === autoSendMessageId
    ) {
      return;
    }

    const userMessage = messages.find(
      (message) =>
        message.id === autoSendMessageId && message.sender === "user",
    );
    if (!userMessage) return;

    autoSentMessageIdRef.current = autoSendMessageId;
    router.replace(`/${params.chatId}`);
    if (!remoteReply && userMessage.requestId && canAutoSend(messages, userMessage)) {
      void handleSendMessage({
        message: userMessage.content,
        messageId: userMessage.id,
        requestId: userMessage.requestId,
        isAutoTrigger: true,
      });
    }
  }, [
    autoSendMessageId,
    canWrite,
    handleSendMessage,
    isLoading,
    isStreaming,
    messages,
    params.chatId,
    remoteReply,
    router,
    startingReply,
  ]);

  const handleRetry = useCallback((turn: ChatTurnType) => {
    if (!turn.requestId || !turn.user || isStreaming) return;
    void handleSendMessage({
      message: turn.user.content,
      messageId: turn.user.id,
      requestId: turn.requestId,
      isAutoTrigger: true,
      retry: true,
    });
  }, [handleSendMessage, isStreaming]);

  const handleCreateBranch = async (
    message: ChatMessageRecord,
    editedText: string,
  ) => {
    const controller = new AbortController();
    branchController.current = controller;
    const scope = accountId ? await accountDraftScope(accountId) : chat?.guestScope;
    if (!scope || branchController.current !== controller) return;
    const response = await fetch("/api/parrot-chat/branch", {
      method: "POST",
      signal: controller.signal,
      headers: { "Content-Type": "application/json", "x-parrot-draft-scope": scope },
      body: JSON.stringify({
        requestId: crypto.randomUUID(),
        sourceChatId: params.chatId,
        sourceMessageId: message.id,
        editedText: editedText.trim(),
      }),
    });
    if (branchController.current !== controller) return;
    if (response.status === 412) {
      const owner = questionDraftKey(accountId, chat?.guestScope, params.chatId, draftGeneration);
      if (owner) rejectedEdit.current = { scope: owner, messageId: message.id, text: editedText };
      void reverify();
      return;
    }
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as
        | { error?: string }
        | null;
      throw new Error(body?.error || "Unable to create conversation branch");
    }

    const data = (await response.json()) as {
      chatId: string;
      title: string;
      editedMessageId: string;
    };
    if (controller.signal.aborted || branchController.current !== controller) return;
    upsertChat({ id: data.chatId, conversationName: data.title }, chat?.guestScope);
    router.push(
      `/${data.chatId}?autoSendMessageId=${encodeURIComponent(data.editedMessageId)}`,
    );
  };

  const stopActiveResponse = async () => {
    const activeRequest = activeRequestRef.current ?? remoteReply;
    const controller = abortControllerRef.current;
    if (!activeRequest || stopControllerRef.current) return;
    const stopController = new AbortController();
    stopControllerRef.current = stopController;
    try {
      const response = await fetch(
        `/api/web/chats/${encodeURIComponent(params.chatId)}/requests/${encodeURIComponent(activeRequest.requestId)}/stop`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(activeRequest.generation && { "x-parrot-generation": activeRequest.generation }),
          },
          body: JSON.stringify({}),
          signal: AbortSignal.any([stopController.signal, AbortSignal.timeout(10_000)]),
        },
      );
      if (!response.ok) {
        console.error("Unable to persist stopped response state");
        return;
      }
    } catch (error) {
      console.error("Unable to persist stopped response state:", error);
    } finally {
      if (stopControllerRef.current === stopController) {
        stopControllerRef.current = null;
        if (controller) controller.abort();
        else void fetchChat(0, true);
      }
    }
  };

  const currentDenomination =
    chat?.effectiveDenomination || chat?.denomination || "reformed-baptist";
  const writing = !readOnly && turns.length > 0;

  if (suspended) return <ChatSessionCheck retry={retrySession} />;
  if (ownerChanged) return <ChatSessionCheck retry={reverify} />;
  if (closing) return <main><p role="status">Conversation deleted.</p></main>;
  return (
    <>
      <ChatShell
        resizeThread={writing ? reading.resizeThread : undefined}
        chats={chats}
        history={history}
        currentChatId={params.chatId}
        title={
          isLoading ? (
            <span
              className="block h-5 w-48 animate-pulse rounded bg-muted motion-reduce:animate-none"
              aria-label="Loading conversation"
            />
          ) : (
            title || "Conversation"
          )
        }
        toolbarEnd={
          <>
            {responses.length > 0 && <ResponseList {...navigation} />}
            {chat?.id === params.chatId && turns.length > 0 && (
              <ShareConversationButton chatId={chat.id} isAuthenticated={Boolean(user)} disabled={authLoading} />
            )}
            {canWrite && <DenominationContextMenu
              denomination={currentDenomination}
              isAuthenticated={Boolean(user?.$id)}
            />}
          </>
        }
        onDelete={(chatId, version) =>
          deleteChat.mutateAsync({ chatId, version }).then(() => undefined)
        }
        onRename={(chatId, conversationName, version) =>
          renameChat.mutateAsync({ chatId, conversationName, version }).then(() => undefined)
        }
      >
        <div className={`flex h-full min-h-0 flex-col ${writing ? styles.thread : ""}`}>
          <div className="relative flex min-h-0 flex-1">
            {canWrite && !isLoading && (
              <button type="button"
                className="sr-only focus:not-sr-only focus:absolute focus:start-3 focus:top-3 focus:z-20 focus:rounded-md focus:bg-primary focus:px-4 focus:py-3 focus:text-primary-foreground focus:shadow-lg"
                onClick={event => {
                  reading.save(event.currentTarget);
                  const reply = composerContainer.current?.querySelector<HTMLElement>("form textarea:enabled, form button:enabled");
                  // On short screens the toolbar can scroll the submit row out of view.
                  if (writing) reply?.closest("form")?.scrollIntoView?.({ block: "nearest" });
                  reply?.focus({ preventScroll: true });
                }}
              >
                Jump to reply
              </button>
            )}
            {responses.length > 0 && <ResponseRail {...navigation} />}
            <div
              ref={messagesContainerRef}
              className={`relative min-w-0 flex-1 overflow-y-auto overscroll-contain px-3 py-5 [overflow-anchor:none] sm:px-6 sm:py-7 ${styles.transcript}`}
              aria-busy={busy}
              tabIndex={0}
              aria-label="Conversation messages"
              role="region"
            >
              <div className="mx-auto w-full max-w-4xl space-y-8 pb-5">
                {isLoading ? (
                  <div className="space-y-7" aria-label="Loading conversation">
                    <div className="ms-auto w-3/4 max-w-xl space-y-2">
                      <Skeleton className="h-20 w-full" />
                      <Skeleton className="ms-auto h-8 w-36" />
                    </div>
                    <Skeleton className="h-48 w-full max-w-[72ch]" />
                  </div>
                ) : pageError ? (
                  <div
                    className="space-y-3 rounded-lg border border-destructive/50 bg-destructive/10 p-4 text-foreground [overflow-wrap:anywhere]"
                    role="alert"
                  >
                    <p>{pageError}</p>
                    <div className="flex flex-wrap gap-3">
                      <Button className="h-auto min-h-11 whitespace-normal" onClick={() => {
                        checkingOwner.current = false;
                        void fetchChat();
                      }}>Try again</Button>
                      <Button asChild variant="outline" className="h-auto min-h-11 whitespace-normal text-center">
                        <Link href="/">Back to chat</Link>
                      </Button>
                    </div>
                  </div>
                ) : turns.length === 0 ? (
                  <p className="py-12 text-center text-muted-foreground">
                    {readOnly ? "This transcript has no messages." : "Ask a theological question to begin."}
                  </p>
                ) : (
                  turns.map((turn) => (
                    <ChatTurn
                      key={turn.key}
                      turn={turn}
                      visibilityOperation={turn.assistant && replyTarget?.messageId === encodeURIComponent(turn.assistant.id) ? replyTarget.operation : undefined}
                      onReplyVisible={onReplyVisible}
                      onSourcesToggle={reading.onSourcesToggle}
                      onEdit={canWrite ? setEditingMessage : undefined}
                      onRetry={canWrite && !busy && status === "idle" &&
                        turn === turns.at(-1) && turn.user && turn.requestId && !turn.assistant
                        ? handleRetry : undefined}
                    />
                  ))
                )}
              </div>
            </div>
            {/* Reserve one row when measuring a selection before Jump to latest appears. */}
            <div className="pointer-events-none absolute inset-x-0 bottom-3 flex min-h-11 flex-wrap justify-center gap-2">
              {turns.length > 0 && reading.away && (
                <Button type="button" size="sm" variant="secondary"
                  className="pointer-events-auto min-h-11 rounded-full border border-border shadow-lg"
                  onClick={reading.latest}>
                  <ArrowDown aria-hidden="true" />
                  Jump to latest
                </Button>
              )}
              {reading.canReturn && (
                <Button type="button" size="sm" variant="secondary"
                  className="pointer-events-auto min-h-11 rounded-full border border-border shadow-lg"
                  onClick={reading.back}>
                  <Undo2 aria-hidden="true" />
                  Back to reading
                </Button>
              )}
            </div>
          </div>

          <div ref={composerContainer} className={`shrink-0 border-t border-border/70 bg-background/95 px-3 py-3 backdrop-blur-sm supports-backdrop-filter:bg-background/80 sm:px-6 ${writing ? styles.footer : ""}`}>
            <div className="mx-auto w-full max-w-4xl">
              {readOnly ? (
                <div className="text-sm">
                  <p className="font-semibold">Read-only · Started via MCP</p>
                  <p className="text-muted-foreground">Continue this conversation in your connected MCP client.</p>
                </div>
              ) : (
                <ChatComposer
                  inThread={writing}
                  {...(canWrite ? composer : { value: "", onChange: () => {} })}
                  onCheck={canWrite && status === "unknown" ? checkSend : undefined}
                  onSubmit={() => void handleSendMessage()}
                  onStop={isStreaming || remoteReply ? () => void stopActiveResponse() : undefined}
                  isSubmitting={composer.isSubmitting || startingReply || Boolean(remoteReply)}
                  isLoading={isLoading || !canWrite}
                  isStreaming={isStreaming}
                  progress={remoteReply ? { title: "Parrot is still replying.", content: "Checking for the saved answer…" } : progress}
                  error={canWrite ? composer.error || (refreshError ? "We couldn’t refresh this conversation." : "") : ""}
                />
              )}
            </div>
          </div>
        </div>
      </ChatShell>

      <EditMessageDialog
        message={editingMessage}
        initialValue={editingMessage?.draft}
        open={canWrite && Boolean(editingMessage)}
        onOpenChange={(open) => {
          if (!open) {
            branchController.current = null;
            setEditingMessage(null);
          }
        }}
        onConfirm={handleCreateBranch}
      />
      <p className="sr-only" aria-live="polite">
        {busy ? "Parrot is responding." : ""}
      </p>
    </>
  );
}

function Conversation() {
  const { user } = useAuth();
  const session = useChatSession();
  return <ChatPageContent key={user ? `user:${user.$id}` : "guest"} {...session} />;
}

export default function ChatPage() {
  const { chatId } = useParams() as { chatId: string };
  return (
    <Suspense
      fallback={
        <div className="min-h-[calc(100vh-var(--app-header-height))]" />
      }
    >
      <Conversation key={chatId} />
    </Suspense>
  );
}
