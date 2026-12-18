// app/kids-discipleship/components/LogsSection.tsx
// Section C: Nurture & Admonition Log
"use client";

import { useState, useCallback, useMemo, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { useAutoGrowingTextarea } from "@/hooks/use-auto-growing-textarea";
import { JournalDraftPrompt, JournalDraftStatus, useJournalDraft } from "@/hooks/use-journal-draft";
import { journalHeaders, verifyJournalResponse } from "@/lib/journal-draft";
import { journalWordError } from "@/lib/journal-words";
import { flattenKidsTags, type HeritageTags } from "@/lib/heritage-tags";
import { LogTagReview } from "./LogTagReview";
import { JournalSaveInfo } from "@/components/journal-save-info";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Heart,
  Plus,
  Loader2,
  ChevronDown,
  ChevronRight,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  BookOpen,
  Lightbulb,
  CheckCircle,
  RefreshCw,
  Trash2,
  AlertCircle,
} from "lucide-react";
import { BibleVerse } from "@/components/BibleVerse";
import type { KidsCall1Output, KidsCall2Output } from "@/lib/prompts/kids-discipleship";
import type { JournalGenerationStatus } from "@/types/journal";

const logDraftSchema = z.object({
  category: z.enum(["NURTURE", "ADMONITION"]),
  entryText: z.string(),
  gospelConnection: z.string(),
});

const emptyLog: z.infer<typeof logDraftSchema> = {
  category: "NURTURE",
  entryText: "",
  gospelConnection: "",
};

interface LogEntry {
  id: string;
  revision?: string;
  entryDate: string;
  entryText: string;
  category: "NURTURE" | "ADMONITION";
  gospelConnection: string | null;
  tags: string[];
  createdAt: string;
  generationStatus?: JournalGenerationStatus;
  statusUnknown?: boolean;
  aiOutput: {
    call1: KidsCall1Output | null;
    call2: KidsCall2Output | null;
  } | null;
}

interface Props {
  userId: string;
  memberId: string;
  childName: string;
  recoveryOnly?: boolean;
}

interface LogsResponse {
  logs: LogEntry[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

// Streaming event types
type StreamEvent =
  | { type: "entry_created"; entry: Partial<LogEntry>; replayed?: boolean }
  | { type: "progress"; stage: string; message: string }
  | { type: "call1_complete"; call1: KidsCall1Output }
  | { type: "call2_complete"; call2: KidsCall2Output }
  | { type: "done"; entry: Partial<LogEntry>; call1: KidsCall1Output; call2: KidsCall2Output }
  | { type: "error"; message: string };

async function readApiError(response: Response, fallback: string) {
  const body = await response.json().catch(() => null);
  return typeof body?.error === "string" ? body.error : fallback;
}

async function consumeLogStream(
  response: Response,
  onEvent: (event: StreamEvent) => void
) {
  if (!response.ok || !response.body) {
    throw new Error(await readApiError(response, "Generation request failed"));
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let receivedTerminalEvent = false;

  const processLine = (line: string) => {
    if (!line.trim()) return;

    const event = JSON.parse(line) as StreamEvent;
    onEvent(event);
    if (event.type === "done" || event.type === "error" || (event.type === "entry_created" && event.replayed)) {
      receivedTerminalEvent = true;
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";
    lines.forEach(processLine);
  }

  buffer += decoder.decode();
  processLine(buffer);

  if (!receivedTerminalEvent) {
    throw new Error("Generation stopped before it finished. Please try again.");
  }
}

function sameRevision(left: LogEntry, right: LogEntry) {
  return left.id === right.id && (left.revision ?? left.id) === (right.revision ?? right.id)
    && left.entryText === right.entryText && left.category === right.category
    && left.gospelConnection === right.gospelConnection;
}

function keepCheckpoints(saved: LogEntry, previous?: LogEntry): LogEntry {
  // A poll can land between a streamed stage and its durable checkpoint.
  // Never carry a previous revision's output over a household edit.
  if (!previous?.aiOutput || !sameRevision(saved, previous)) return saved;
  if ((previous.aiOutput.call2?.tagReviewVersion ?? 0) > (saved.aiOutput?.call2?.tagReviewVersion ?? 0)) return previous;
  if (previous.generationStatus === "complete" && saved.generationStatus !== "complete") return previous;
  if (saved.aiOutput?.call2) return saved;
  return {
    ...saved,
    aiOutput: {
      call1: saved.aiOutput?.call1 ?? previous.aiOutput.call1,
      call2: saved.aiOutput?.call2 ?? previous.aiOutput.call2,
    },
  };
}

async function fetchLogs(
  memberId: string, headers: HeadersInit, previous: LogEntry[], signal: AbortSignal, refreshHistory: boolean,
): Promise<{ data: LogsResponse; reflectionCompleted: boolean }> {
  const params = new URLSearchParams({ memberId });
  const res = await fetch(`/api/kids-discipleship/logs?${params}`, { headers, signal }).then(verifyJournalResponse);
  if (!res.ok) throw new Error("Failed to fetch logs");
  const page: LogsResponse = await res.json();
  // Reuse the history during status polls. A changed page boundary, a change
  // in the number of logs or an explicit invalidation calls for a fresh list.
  const pendingLogs = previous.filter(log => log.generationStatus === "pending");
  const reuseHistory = !refreshHistory && pendingLogs.length > 0 && page.totalPages > 1
    && page.total === previous.length && page.logs.every((log, i) => log.id === previous[i]?.id);
  const entries = new Map(page.logs.map(log => [log.id, log]));
  if (reuseHistory) {
    for (const log of previous.slice(page.logs.length)) entries.set(log.id, log);
  } else {
    for (let n = 2; n <= page.totalPages; n++) {
      params.set("page", String(n));
      const more = await fetch(`/api/kids-discipleship/logs?${params}`, { headers, signal }).then(verifyJournalResponse);
      if (!more.ok) throw new Error("Failed to fetch older logs");
      const older: LogsResponse = await more.json();
      for (const log of older.logs) entries.set(log.id, log);
    }
  }
  // Check pending rows outside the refreshed page, including replays that
  // have not appeared in the list yet. Updating a Map preserves their order.
  for (const pending of pendingLogs) {
    if (reuseHistory ? page.logs.some(log => log.id === pending.id) : entries.has(pending.id)) continue;
    try {
      const detail = await fetch(`/api/kids-discipleship/logs/${pending.id}`, { headers, signal }).then(verifyJournalResponse);
      if (detail.status === 404 || detail.status === 403) {
        entries.delete(pending.id);
        continue;
      }
      const saved = detail.ok && (await detail.json()).log;
      if (saved?.id === pending.id && saved.generationStatus) {
        entries.set(pending.id, saved);
        continue;
      }
    } catch { /* A lost status check is not a failed reflection. */ }
    entries.set(pending.id, { ...pending, statusUnknown: true });
  }
  const prior = new Map(previous.map(log => [log.id, log]));
  const logs = Array.from(entries.values(), log => keepCheckpoints(log, prior.get(log.id)));
  return {
    data: { ...page, logs },
    reflectionCompleted: pendingLogs.some(log => entries.get(log.id)?.generationStatus === "complete"),
  };
}

// The keyboard or a wrapping footer can shrink the form without a new
// focus event. Reveal only the clipped part, without scrolling the page.
function keepWritingFieldVisible(panel: HTMLDivElement | null) {
  if (!panel || typeof ResizeObserver === "undefined") return;
  const observer = new ResizeObserver(() => {
    const field = document.activeElement;
    if (!(field instanceof HTMLTextAreaElement) || !panel.contains(field)) return;
    const bounds = panel.getBoundingClientRect();
    const input = field.getBoundingClientRect();
    if (input.bottom > bounds.bottom) panel.scrollTop += input.bottom - bounds.bottom + 4;
    else if (input.top < bounds.top) panel.scrollTop -= bounds.top - input.top + 4;
  });
  observer.observe(panel);
  return () => observer.disconnect();
}

export function LogsSection({ userId, memberId, childName, recoveryOnly }: Props) {
  const queryClient = useQueryClient();
  const logTitle = useRef<HTMLHeadingElement>(null);
  const reviewTab = useRef<HTMLButtonElement>(null);
  const draft = useJournalDraft({ userId, memberId, kind: "log", schema: logDraftSchema });
  const fields = draft.fields ?? emptyLog;
  const { category: selectedCategory, entryText, gospelConnection } = fields;
  const wordError = journalWordError(entryText);
  const chooseCategory = (category: LogEntry["category"]) => {
    if (category !== selectedCategory) draft.update({ ...fields, category });
  };
  const {
    textareaRef: entryTextareaRef,
    handleInput: handleEntryInput,
  } = useAutoGrowingTextarea(entryText, {
    minHeight: 128,
    maxHeight: 420,
    maxViewportRatio: 0.34,
    enabled: draft.editing,
  });
  const {
    textareaRef: gospelConnectionTextareaRef,
    handleInput: handleGospelConnectionInput,
  } = useAutoGrowingTextarea(gospelConnection, {
    minHeight: 80,
    maxHeight: 240,
    maxViewportRatio: 0.2,
    enabled: draft.editing,
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [streamProgress, setStreamProgress] = useState<string | null>(null);
  const [streamedLog, setStreamedLog] = useState<LogEntry | null>(null);
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const [retryingLogId, setRetryingLogId] = useState<string | null>(null);
  const [retryProgress, setRetryProgress] = useState<{
    id: string;
    message: string;
  } | null>(null);
  const [logActionError, setLogActionError] = useState<{
    id: string;
    message: string;
    review?: boolean;
  } | null>(null);
  const [pendingDeleteLog, setPendingDeleteLog] = useState<LogEntry | null>(null);
  const [deletingLogId, setDeletingLogId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [filterCategory, setFilterCategory] = useState<string>("all");
  const [pagesByFilter, setPagesByFilter] = useState<Record<string, number>>({});

  const PAGE_SIZE = 5;

  // Parents can share a child, but a newly verified account must not
  // inherit another account's pending rows while its own list loads.
  const logsKey = useMemo(() => ["kids-discipleship", "logs", memberId, userId], [memberId, userId]);
  const { data, isLoading, isRefetchError } = useQuery({
    queryKey: logsKey,
    queryFn: async ({ signal }) => {
      const headers = await journalHeaders(userId);
      const cached = queryClient.getQueryState<LogsResponse>(logsKey);
      const result = await fetchLogs(memberId, headers, cached?.data?.logs ?? [], signal, !!cached?.isInvalidated);
      // Polling can be the only completion signal after a reload or a dropped stream.
      if (result.reflectionCompleted && !signal.aborted) {
        void queryClient.invalidateQueries({ queryKey: ["kids-discipleship", "prayer-focus", memberId] });
      }
      return result.data;
    },
    enabled: !!userId && !!memberId,
    refetchInterval: query => query.state.data?.logs.some(log => log.generationStatus === "pending") ? 3000 : false,
  });

  // A disconnected stream can miss stages already stored for this log.
  const savedLog = data?.logs.find(log => log.id === streamedLog?.id);
  const newLogEntry = savedLog
    ? keepCheckpoints(savedLog, streamedLog ?? undefined)
    : streamedLog?.generationStatus === "pending" ? null : streamedLog;

  const reconcileReflection = useCallback((entry: LogEntry, status: "pending" | "complete") => {
    // Record the observed outcome before refetching. The list can still be
    // pending after done, or a disconnected retry may have finished elsewhere.
    if (!queryClient.getQueryState(logsKey)) return;
    // Hand off the pending card to the query. If its detail is deleted or
    // access is removed, don't fall back to displaying the old stream.
    const reconcile = (current: LogEntry): LogEntry => {
      if (!sameRevision(current, entry) || current.generationStatus === "complete") return current;
      return status === "pending" ? { ...current, generationStatus: status }
        : { ...current, tags: entry.tags, aiOutput: entry.aiOutput, generationStatus: status, statusUnknown: false };
    };
    setStreamedLog(current => current ? reconcile(current) : current);
    queryClient.setQueryData<LogsResponse>(logsKey, previous => {
      const page = previous ?? { logs: [], page: 1, limit: 20, total: 0, totalPages: 0 };
      const present = page.logs.find(log => log.id === entry.id);
      const next = reconcile(present ?? entry);
      if (next === present) return previous;
      return {
        ...page,
        logs: present ? page.logs.map(log => log === present ? next : log) : [next, ...page.logs],
      };
    });
  }, [logsKey, queryClient]);

  const updateVisibleLog = useCallback(
    (source: LogEntry, update: (entry: LogEntry) => LogEntry) => {
      const apply = (current: LogEntry) => sameRevision(current, source) && current.generationStatus !== "complete"
        ? update(current) : current;
      setStreamedLog(current => current ? apply(current) : current);
      queryClient.setQueryData<LogsResponse>(
        logsKey,
        (current) =>
          current
            ? {
                ...current,
                logs: current.logs.map(apply),
              }
            : current
      );
    },
    [logsKey, queryClient]
  );

  const removeVisibleLog = useCallback(
    (logId: string) => {
      setStreamedLog((current) =>
        current?.id === logId ? null : current
      );
      queryClient.setQueryData<LogsResponse>(
        logsKey,
        (current) => {
          if (!current) return current;
          const logs = current.logs.filter((entry) => entry.id !== logId);
          const removedFromCache = logs.length !== current.logs.length;
          const total = removedFromCache
            ? Math.max(0, current.total - 1)
            : current.total;
          return {
            ...current,
            logs,
            total,
            totalPages: Math.ceil(total / current.limit),
          };
        }
      );
    },
    [logsKey, queryClient]
  );

  // Filter logs client-side based on selected category
  const awaitingReview = useMemo(() =>
    data?.logs.filter(log => log.aiOutput?.call2?.tagReviewVersion === 0) ?? [], [data?.logs]);
  const logs = useMemo(() => {
    const allLogs: LogEntry[] = data?.logs || [];
    if (filterCategory === "all") return allLogs;
    if (filterCategory === "review") return awaitingReview;
    return allLogs.filter((log) => log.category === filterCategory);
  }, [data?.logs, filterCategory, awaitingReview]);

  // Pagination logic
  const total = logs.length;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const activePage = pagesByFilter[filterCategory] ?? 1;
  const currentPage = Math.min(activePage, totalPages);

  const setPageForFilter = useCallback(
    (nextPage: number) => {
      setPagesByFilter((prev) => {
        const clamped = Math.max(1, Math.min(nextPage, totalPages));
        if (prev[filterCategory] === clamped) {
          return prev;
        }
        return { ...prev, [filterCategory]: clamped };
      });
    },
    [filterCategory, totalPages]
  );

  const handleFilterChange = useCallback(
    (value: string) => {
      if (value !== filterCategory) {
        setPagesByFilter((prev) => (prev[value] === 1 ? prev : { ...prev, [value]: 1 }));
      }
      setFilterCategory(value);
    },
    [filterCategory]
  );

  const pagedLogs = useMemo(() => {
    const start = (currentPage - 1) * PAGE_SIZE;
    return logs.slice(start, start + PAGE_SIZE);
  }, [logs, currentPage, PAGE_SIZE]);

  const canPrev = currentPage > 1;
  const canNext = currentPage < totalPages;
  const filterSuffix = filterCategory === "all" ? "" : filterCategory === "review" ? " awaiting review" : ` in ${filterCategory}`;

  // Pagination controls component
  const paginationControls = (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
      <span>
        {Math.min((currentPage - 1) * PAGE_SIZE + 1, total)}-{Math.min(currentPage * PAGE_SIZE, total)} of {total}
        {filterSuffix && ` ${filterSuffix}`}
      </span>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          size="sm"
          variant="outline"
          onClick={() => setPageForFilter(1)}
          disabled={!canPrev}
          aria-label="Go to first page"
        >
          <ChevronFirst className="h-4 w-4" aria-hidden="true" />
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => setPageForFilter(currentPage - 1)}
          disabled={!canPrev}
          aria-label="Go to previous page"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </Button>
        <span className="px-1">
          Page {currentPage} / {totalPages}
        </span>
        <Button
          size="sm"
          variant="outline"
          onClick={() => setPageForFilter(currentPage + 1)}
          disabled={!canNext}
          aria-label="Go to next page"
        >
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => setPageForFilter(totalPages)}
          disabled={!canNext}
          aria-label="Go to last page"
        >
          <ChevronLast className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );

  const handleSubmit = async () => {
    if (wordError || isSubmitting) return;

    setIsSubmitting(true);
    setStreamProgress("Creating log...");
    setSubmissionError(null);
    setLogActionError(null);
    let created: LogEntry | undefined;
    let interrupted = false;

    try {
      const { headers, draftId, confirm } = await draft.prepare();
      const response = await fetch("/api/kids-discipleship/logs", {
        method: "POST",
        headers,
        body: JSON.stringify({
          draftId,
          memberId,
          category: selectedCategory,
          entryText,
          gospelConnection: gospelConnection || null,
        }),
      }).then(verifyJournalResponse);

      await consumeLogStream(response, (event) => {
        if (!created && event.type !== "entry_created" && event.type !== "error") {
          throw new Error("We couldn’t confirm that this log was saved.");
        }
        switch (event.type) {
          case "entry_created": {
            if (typeof event.entry?.id !== "string" || !event.entry.id.trim()) {
              throw new Error("We couldn’t confirm that this log was saved.");
            }
            // A recovered first log can be saved before the new month's
            // vision. Keep the section mounted when its draft disappears.
            const progression = ["kids-discipleship", "progression", userId, memberId];
            const state = queryClient.getQueryState<{ hasLogs: boolean }>(progression);
            if (state) {
              queryClient.setQueryData<{ hasLogs: boolean }>(progression, previous => ({ ...previous, hasLogs: true }));
              if (!state.data?.hasLogs || state.fetchStatus === "fetching") {
                void queryClient.invalidateQueries({ queryKey: progression });
              }
            }
            confirm();
            created = {
              id: event.entry.id,
              revision: event.entry.revision,
              entryDate: event.entry.entryDate || new Date().toISOString(),
              entryText: event.entry.entryText || entryText,
              category:
                (event.entry.category as "NURTURE" | "ADMONITION") ||
                selectedCategory,
              gospelConnection:
                event.entry.gospelConnection || gospelConnection || null,
              tags: event.entry.tags ?? [],
              createdAt: event.entry.createdAt ?? new Date().toISOString(),
              aiOutput: event.entry.aiOutput ?? null,
            };
            interrupted = !event.replayed || event.entry.generationStatus === "pending";
            setStreamedLog(created);
            if (event.replayed && !interrupted && created.aiOutput?.call1 && created.aiOutput.call2) {
              reconcileReflection(created, "complete");
            }
            break;
          }

          case "progress":
            setStreamProgress(event.message);
            break;

          case "call1_complete":
            setStreamedLog((current) =>
              current
                ? {
                    ...current,
                    aiOutput: { call1: event.call1, call2: null },
                  }
                : null
            );
            break;

          case "call2_complete":
            setStreamedLog((current) =>
              current
                ? {
                    ...current,
                    aiOutput: {
                      call1: current.aiOutput?.call1 || null,
                      call2: event.call2,
                    },
                  }
                : null
            );
            break;

          case "done":
            if (!created || (event.entry.id && event.entry.id !== created.id) ||
                (event.entry.revision && event.entry.revision !== (created.revision ?? created.id))) break;
            interrupted = false;
            reconcileReflection(
              { ...created, tags: event.entry.tags || [], aiOutput: { call1: event.call1, call2: event.call2 } },
              "complete"
            );
            break;

          case "error":
            interrupted = false;
            throw new Error(event.message);
        }
      });

      void queryClient.invalidateQueries({
        queryKey: ["kids-discipleship", "prayer-focus", memberId],
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Failed to create log";
      if (created) {
        setLogActionError({ id: created.id, message });
      } else {
        setSubmissionError(message);
      }
    } finally {
      // Keep the saved log in history even if the reflection stream broke.
      if (created) {
        if (interrupted) reconcileReflection(created, "pending");
        await queryClient.invalidateQueries({
          queryKey: ["kids-discipleship", "logs", memberId],
        });
      }
      setIsSubmitting(false);
      setStreamProgress(null);
    }
  };

  const handleRetry = useCallback(
    async (entry: LogEntry) => {
      if (retryingLogId || deletingLogId || entry.generationStatus === "pending") return;

      setRetryingLogId(entry.id);
      setRetryProgress({
        id: entry.id,
        message: "Regenerating shepherding reflection...",
      });
      setLogActionError(null);
      let interrupted = true;

      try {
        const response = await fetch(
          `/api/kids-discipleship/logs/${entry.id}/reprocess`,
          { method: "POST", headers: { ...await journalHeaders(userId), "x-parrot-log-revision": entry.revision ?? entry.id } }
        ).then(verifyJournalResponse);

        // Both a live lease and a completed reflection require reconciliation.
        if (response.status === 409) return;
        interrupted = response.ok;
        await consumeLogStream(response, (event) => {
          switch (event.type) {
            case "entry_created":
              break;

            case "progress":
              setRetryProgress({ id: entry.id, message: event.message });
              break;

            case "call1_complete":
              updateVisibleLog(entry, (current) => ({
                ...current,
                aiOutput: { call1: event.call1, call2: null },
              }));
              break;

            case "call2_complete":
              updateVisibleLog(entry, (current) => ({
                ...current,
                aiOutput: {
                  call1: current.aiOutput?.call1 || null,
                  call2: event.call2,
                },
              }));
              break;

            case "done":
              if ((event.entry.id && event.entry.id !== entry.id) ||
                  (event.entry.revision && event.entry.revision !== (entry.revision ?? entry.id))) break;
              interrupted = false;
              reconcileReflection(
                { ...entry, tags: event.entry.tags || [], aiOutput: { call1: event.call1, call2: event.call2 } },
                "complete"
              );
              break;

            case "error":
              interrupted = false;
              throw new Error(event.message);
          }
        });

        void queryClient.invalidateQueries({ queryKey: ["kids-discipleship", "prayer-focus", memberId] });
      } catch (error) {
        setLogActionError({
          id: entry.id,
          message:
            error instanceof Error
              ? error.message
              : "AI processing failed. Please try again.",
        });
      } finally {
        // A dropped stream can miss a committed stage. Wait for the saved
        // record before offering another retry, even on error or conflict.
        if (interrupted) reconcileReflection(entry, "pending");
        await queryClient.invalidateQueries({ queryKey: ["kids-discipleship", "logs", memberId] });
        setRetryingLogId(null);
        setRetryProgress(null);
      }
    },
    [
      deletingLogId,
      memberId,
      queryClient,
      retryingLogId,
      updateVisibleLog,
      reconcileReflection,
      userId,
    ]
  );

  async function saveTags(entry: LogEntry, tags: HeritageTags) {
    const response = await fetch(`/api/kids-discipleship/logs/${entry.id}`, {
      method: "PATCH",
      headers: { ...await journalHeaders(userId), "x-parrot-log-revision": entry.revision ?? entry.id },
      body: JSON.stringify({ tags, tagReviewVersion: entry.aiOutput?.call2?.tagReviewVersion ?? 0 }),
    }).then(verifyJournalResponse);
    const focusKey = ["kids-discipleship", "prayer-focus", memberId];
    if (!response.ok) {
      const message = await readApiError(response, "Couldn’t save tags. Please try again.");
      if (response.status === 409 || response.status === 404) {
        setLogActionError({ id: entry.id, message, review: true });
        void queryClient.invalidateQueries({ queryKey: logsKey });
        void queryClient.invalidateQueries({ queryKey: focusKey });
      }
      throw new Error(message);
    }
    const review: { tags: HeritageTags; tagReviewVersion: number } = await response.json();
    // Stop a poll started before the review from replacing these tags with stale suggestions.
    await queryClient.cancelQueries({ queryKey: logsKey });
    const apply = (log: LogEntry): LogEntry => {
      if (!sameRevision(log, entry) || !log.aiOutput?.call2 ||
        (log.aiOutput.call2.tagReviewVersion ?? 0) >= review.tagReviewVersion) return log;
      return {
        ...log, tags: flattenKidsTags(review),
        aiOutput: { ...log.aiOutput, call2: { ...log.aiOutput.call2, ...review } },
      };
    };
    setLogActionError(current => current?.id === entry.id ? null : current);
    setStreamedLog(current => current && apply(current));
    queryClient.setQueryData<LogsResponse>(logsKey, page => page && { ...page, logs: page.logs.map(apply) });
    void queryClient.invalidateQueries({ queryKey: focusKey });
  }

  const handleDelete = useCallback(async () => {
    if (!pendingDeleteLog || deletingLogId) return;

    const logId = pendingDeleteLog.id;
    setDeletingLogId(logId);
    setDeleteError(null);

    try {
      const response = await fetch(
        `/api/kids-discipleship/logs/${logId}`,
        { method: "DELETE" }
      );

      if (!response.ok) {
        throw new Error(await readApiError(response, "Failed to delete log"));
      }

      removeVisibleLog(logId);
      setPendingDeleteLog(null);
      setLogActionError((current) =>
        current?.id === logId ? null : current
      );
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ["kids-discipleship", "progression", userId, memberId],
        }),
        queryClient.invalidateQueries({
          queryKey: ["kids-discipleship", "logs", memberId],
        }),
        queryClient.invalidateQueries({
          queryKey: ["kids-discipleship", "prayer-focus", memberId],
        }),
      ]);
    } catch (error) {
      console.error("Error deleting kids log:", error);
      setDeleteError(
        error instanceof Error ? error.message : "Failed to delete log"
      );
    } finally {
      setDeletingLogId(null);
    }
  }, [
    deletingLogId,
    memberId,
    pendingDeleteLog,
    queryClient,
    removeVisibleLog,
    userId,
  ]);

  if (isLoading) {
    return (
      <Card>
        <CardHeader>
          <Skeleton className="h-6 w-48" />
        </CardHeader>
        <CardContent>
          <Skeleton className="h-32 w-full" />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="@container">
      <CardHeader className="@max-2xs:px-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex-1 basis-64">
            <CardTitle className="flex items-center gap-2">
              <Heart className="h-5 w-5 text-accent" />
              Nurture & Admonition Log
            </CardTitle>
            <CardDescription className="mt-1">
              &quot;Bring them up in the nurture and admonition of the Lord.&quot; — Ephesians 6:4
            </CardDescription>
          </div>
          <Dialog
            open={draft.editing}
            onOpenChange={(open) => {
              if (isSubmitting) return;
              setSubmissionError(null);
              if (open) draft.start(emptyLog);
              else draft.close();
            }}
          >
            {!recoveryOnly && !draft.available && (
              <DialogTrigger asChild>
                <Button size="sm" disabled={isSubmitting}>
                  <Plus className="h-4 w-4 mr-2" />
                  New Log
                </Button>
              </DialogTrigger>
            )}
            <DialogContent
              className="flex max-h-[calc(100dvh-2rem)] w-[calc(100vw-32px)] max-w-lg flex-col gap-0 scroll-py-2 overflow-y-auto overscroll-contain rounded-2xl p-0 [overflow-wrap:anywhere] sm:max-h-[90dvh]"
              onOpenAutoFocus={(event) => {
                // A long introduction can put the first category below the fold.
                const target = draft.dirty ? entryTextareaRef.current : logTitle.current;
                if (target) {
                  event.preventDefault();
                  target.focus();
                }
              }}
              onCloseAutoFocus={draft.focusResume}
            >
              <DialogHeader className="shrink-0 pl-[min(1.25rem,20px)] pt-5 pr-10 pb-2 text-left sm:pl-6 sm:pt-6 sm:pr-12">
                <DialogTitle
                  ref={logTitle}
                  tabIndex={-1}
                  className="max-h-[max(20dvh,4em)] overflow-y-auto [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  Log a Parenting Moment for {childName}
                </DialogTitle>
              </DialogHeader>
              <div
                ref={keepWritingFieldVisible}
                className="min-h-24 flex-1 space-y-4 scroll-py-2 overflow-y-auto px-[min(1.25rem,20px)] pt-2 pb-4 sm:px-6"
              >
                <DialogDescription className="text-sm leading-relaxed">
                  Record what happened and how you responded. The reflection will help you consider the heart and connect the moment to Christ.
                </DialogDescription>
                <JournalDraftStatus draft={draft} disabled={isSubmitting} />
                {/* Category Toggle */}
                <div>
                  <Label className="mb-2 block">Category</Label>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant={selectedCategory === "NURTURE" ? "default" : "outline"}
                      className="h-auto min-h-9 flex-1 basis-32 gap-1 px-2 whitespace-normal underline-offset-4 aria-pressed:bg-success aria-pressed:text-success-foreground aria-pressed:underline aria-pressed:hover:bg-success"
                      disabled={isSubmitting}
                      aria-pressed={selectedCategory === "NURTURE"}
                      onClick={() => chooseCategory("NURTURE")}
                    >
                      <CheckCircle className="h-4 w-4" />
                      Nurture
                    </Button>
                    <Button
                      type="button"
                      variant={selectedCategory === "ADMONITION" ? "default" : "outline"}
                      className="h-auto min-h-9 flex-1 basis-32 gap-1 px-2 whitespace-normal underline-offset-4 aria-pressed:bg-warning aria-pressed:text-warning-foreground aria-pressed:underline aria-pressed:hover:bg-warning"
                      disabled={isSubmitting}
                      aria-pressed={selectedCategory === "ADMONITION"}
                      onClick={() => chooseCategory("ADMONITION")}
                    >
                      <Lightbulb className="h-4 w-4" />
                      Admonition
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground mt-2">
                    {selectedCategory === "NURTURE"
                      ? "Celebrating obedience — catching them doing good"
                      : "Correcting disobedience — redirecting the heart"}
                  </p>
                </div>

                {/* What happened */}
                <div>
                  <Label htmlFor="entryText">What happened?</Label>
                  <Textarea
                    ref={entryTextareaRef}
                    id="entryText"
                    aria-describedby="log-save-info"
                    aria-invalid={!!entryText && !!wordError}
                    placeholder={
                      selectedCategory === "NURTURE"
                        ? "Describe the moment of obedience and how you blessed them..."
                        : "Describe the moment of disobedience and how you shepherded their heart..."
                    }
                    value={entryText}
                    onInput={handleEntryInput}
                    onChange={(e) => draft.update({ ...fields, entryText: e.target.value })}
                    className="min-h-[128px] max-h-[34dvh] resize-none overflow-y-hidden bg-input-bg"
                    disabled={isSubmitting}
                  />
                </div>

                {/* Gospel connection */}
                <div>
                  <Label htmlFor="gospelConnection">Gospel Connection (optional)</Label>
                  <Textarea
                    ref={gospelConnectionTextareaRef}
                    id="gospelConnection"
                    placeholder="How did you point them to Jesus in this moment?"
                    value={gospelConnection}
                    onInput={handleGospelConnectionInput}
                    onChange={(e) => draft.update({ ...fields, gospelConnection: e.target.value })}
                    className="min-h-[80px] max-h-[20dvh] resize-none overflow-y-hidden bg-input-bg"
                    disabled={isSubmitting}
                  />
                </div>
              </div>

              {submissionError && (
                <p role="alert" className="status-text--warning px-5 pb-3 text-sm sm:px-6">
                  {submissionError}
                </p>
              )}
              <JournalSaveInfo id="log-save-info" error={wordError} audience="Everyone in your household can read this log." />
              <DialogFooter className="shrink-0 flex-row flex-wrap justify-end gap-2 bg-background px-[min(1.25rem,20px)] py-3 sm:px-6 sm:space-x-0">
                <DialogClose asChild>
                  <Button variant="outline" className="h-auto min-h-9 flex-auto whitespace-normal px-2 sm:flex-none sm:px-4" disabled={isSubmitting}>
                    Close log
                  </Button>
                </DialogClose>
                <Button
                  className="h-auto min-h-9 flex-auto whitespace-normal px-2 sm:flex-none sm:px-4"
                  onClick={handleSubmit}
                  aria-describedby="log-save-info"
                  disabled={!!wordError || isSubmitting}
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                      Saving...
                    </>
                  ) : (
                    <>
                      Save Log
                      <ChevronRight className="ml-1 h-4 w-4" aria-hidden="true" />
                    </>
                  )}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </CardHeader>

      <CardContent className="space-y-4 @max-2xs:px-2">
        <JournalDraftPrompt draft={draft} title={`Resume ${childName}’s log?`} />

        {/* Streaming progress */}
        {isSubmitting && streamProgress && (
          <div className="p-4 rounded-lg bg-muted/50 flex items-center gap-3">
            <Loader2 className="h-5 w-5 animate-spin text-accent" />
            <span>{streamProgress}</span>
          </div>
        )}

        {logActionError?.review && <p role="alert" className="text-sm text-warning">{logActionError.message}</p>}

        {/* New log entry with AI reflection */}
        {newLogEntry && (
          <LogCard
            entry={newLogEntry}
            onSaveTags={saveTags}
            isNew
            statusUnknown={isRefetchError}
            isProcessing={
              isSubmitting || retryingLogId === newLogEntry.id
            }
            processMessage={
              retryProgress?.id === newLogEntry.id
                ? retryProgress.message
                : streamProgress
            }
            actionError={
              logActionError?.id === newLogEntry.id
                ? logActionError.message
                : null
            }
            isDeleting={deletingLogId === newLogEntry.id}
            onRetry={() => handleRetry(newLogEntry)}
            onDelete={() => {
              setPendingDeleteLog(newLogEntry);
              setDeleteError(null);
            }}
          />
        )}

        {/* Filter tabs */}
        <Tabs value={filterCategory} onValueChange={handleFilterChange}>
          <TabsList className="h-auto flex-wrap">
            <TabsTrigger value="all">All</TabsTrigger>
            <TabsTrigger value="NURTURE" className="data-[state=active]:text-success">
              Nurture
            </TabsTrigger>
            <TabsTrigger value="ADMONITION" className="max-w-full whitespace-normal data-[state=active]:text-warning">
              Admonition
            </TabsTrigger>
            {(awaitingReview.length > 0 || filterCategory === "review") && (
              <TabsTrigger ref={reviewTab} value="review" className="max-w-full whitespace-normal">
                Review tags ({awaitingReview.length})
              </TabsTrigger>
            )}
          </TabsList>
        </Tabs>

        {/* Logs list */}
        {filterCategory === "review" && !logs.length ? (
          <p role="status" className="py-6 text-center text-sm text-muted-foreground">All tags reviewed.</p>
        ) : logs.length === 0 && !newLogEntry ? (
          <div className="text-center py-12 text-muted-foreground">
            <Heart className="h-12 w-12 mx-auto mb-4 opacity-50 text-accent" />
            <h3 className="text-lg font-medium mb-1">No logs yet</h3>
            <p className="text-sm">Start recording parenting moments to track growth.</p>
          </div>
        ) : (
          <div className="space-y-4">
            {paginationControls}

            <div className="space-y-4">
              {pagedLogs
                .filter((log) => !newLogEntry || log.id !== newLogEntry.id)
                .map((log) => (
                  <LogCard
                    key={log.id}
                    entry={log}
                    reviewTab={filterCategory === "review" ? reviewTab : undefined}
                    onSaveTags={saveTags}
                    statusUnknown={isRefetchError}
                    isProcessing={retryingLogId === log.id}
                    processMessage={
                      retryProgress?.id === log.id
                        ? retryProgress.message
                        : null
                    }
                    actionError={
                      logActionError?.id === log.id
                        ? logActionError.message
                        : null
                    }
                    isDeleting={deletingLogId === log.id}
                    onRetry={() => handleRetry(log)}
                    onDelete={() => {
                      setPendingDeleteLog(log);
                      setDeleteError(null);
                    }}
                  />
                ))}
            </div>

            {paginationControls}
          </div>
        )}
      </CardContent>

      <Dialog
        open={!!pendingDeleteLog}
        onOpenChange={(open) => {
          if (!open && !deletingLogId) {
            setPendingDeleteLog(null);
            setDeleteError(null);
          }
        }}
      >
        <DialogContent className="max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle>Delete Heritage Journal log?</DialogTitle>
            <DialogDescription>
              This permanently deletes the parenting log and its shepherding reflection. This action cannot be undone.
            </DialogDescription>
          </DialogHeader>

          {pendingDeleteLog && (
            <p className="line-clamp-3 rounded-lg bg-muted/40 p-3 text-sm text-muted-foreground">
              {pendingDeleteLog.entryText}
            </p>
          )}

          {deleteError && (
            <p className="status-text--warning text-sm" role="alert">
              {deleteError}
            </p>
          )}

          <DialogFooter className="gap-2 sm:space-x-0">
            <Button
              variant="outline"
              onClick={() => {
                setPendingDeleteLog(null);
                setDeleteError(null);
              }}
              disabled={!!deletingLogId}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleDelete}
              disabled={!!deletingLogId}
            >
              {deletingLogId ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                  Deleting...
                </>
              ) : (
                <>
                  <Trash2 className="mr-2 h-4 w-4" aria-hidden="true" />
                  Delete Log
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

// Log Card Component
function LogCard({
  entry,
  reviewTab,
  isNew,
  statusUnknown,
  isProcessing = false,
  processMessage,
  actionError,
  isDeleting = false,
  onRetry,
  onSaveTags,
  onDelete,
}: {
  entry: LogEntry;
  reviewTab?: React.RefObject<HTMLButtonElement | null>;
  isNew?: boolean;
  statusUnknown: boolean;
  isProcessing?: boolean;
  processMessage?: string | null;
  actionError?: string | null;
  isDeleting?: boolean;
  onRetry: () => void;
  onSaveTags: (entry: LogEntry, tags: HeritageTags) => Promise<void>;
  onDelete: () => void;
}) {
  const [showReflection, setShowReflection] = useState(isNew);
  // The editor remounts on every tag version. Keep the trigger ref on the card.
  const tagButton = useRef<HTMLButtonElement>(null);
  const pending = entry.generationStatus === "pending";
  const incomplete = entry.generationStatus
    ? ["partial", "failed"].includes(entry.generationStatus)
    : !entry.aiOutput?.call1 || !entry.aiOutput.call2;

  const formatDate = (dateStr: string) => {
    return new Date(dateStr).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  };

  return (
    <div
      className={`p-5 @max-2xs:px-2 rounded-xl border ${
        isNew ? "border-accent bg-accent/5" : "bg-card shadow-xs"
      }`}
    >
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge
            variant="outline"
            className={
              entry.category === "NURTURE"
                ? "border-success/30 bg-success/10 text-success"
                : "border-warning/30 bg-warning/10 text-warning"
            }
          >
            {entry.category === "NURTURE" ? (
              <CheckCircle className="h-3 w-3 mr-1" />
            ) : (
              <Lightbulb className="h-3 w-3 mr-1" />
            )}
            {entry.category}
          </Badge>
          {isNew && <Badge variant="default" className="bg-accent text-accent-foreground">New</Badge>}
        </div>
        <div className="flex items-center gap-1">
          <span className="text-right text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
            {formatDate(entry.entryDate)}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8 shrink-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            onClick={onDelete}
            disabled={isProcessing || pending || isDeleting}
            aria-label={`Delete log from ${formatDate(entry.entryDate)}`}
            title="Delete log"
          >
            {isDeleting ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            )}
          </Button>
        </div>
      </div>

      <p className="text-sm leading-relaxed mb-4">{entry.entryText}</p>

      {/* Gospel Connection if provided */}
      {entry.gospelConnection && (
        <div className="mb-4 p-3 rounded-lg bg-accent/10 border border-accent/20">
          <p className="text-xs font-bold text-accent uppercase tracking-wider mb-1">Gospel Connection</p>
          <p className="text-sm">{entry.gospelConnection}</p>
        </div>
      )}

      {(entry.tags.length > 0 || entry.aiOutput?.call2?.tags) && (
        <div className="mb-4 flex flex-wrap items-center gap-1.5">
          {entry.aiOutput?.call2?.tagReviewVersion === 0 && (
            <span className="w-full text-xs text-muted-foreground">Suggested tags · Awaiting review</span>
          )}
          {entry.tags.map((tag) => (
            <Badge key={tag} variant="outline" className="text-xs bg-muted">
              {tag}
            </Badge>
          ))}
          {entry.aiOutput?.call2?.tags && !incomplete && !isProcessing && !pending && !isDeleting && (
            <LogTagReview
              key={JSON.stringify([entry.revision ?? entry.id, entry.aiOutput.call2.tagReviewVersion])}
              triggerRef={tagButton}
              reviewTab={reviewTab}
              category={entry.category}
              entryText={entry.entryText}
              tags={entry.aiOutput.call2.tags}
              pending={entry.aiOutput.call2.tagReviewVersion === 0}
              onSave={tags => onSaveTags(entry, tags)}
            />
          )}
        </div>
      )}

      {(isProcessing || pending) && (
        <div
          className="mb-4 flex items-center gap-3 rounded-lg bg-muted/50 p-4"
          role="status"
        >
          <Loader2 className="h-5 w-5 shrink-0 animate-spin text-accent" aria-hidden="true" />
          <span className="text-sm">
            {pending
              ? statusUnknown || entry.statusUnknown
                ? "Your entry was saved. We couldn’t check the reflection yet. We’ll keep checking."
                : "Your entry was saved. Your reflection is still in progress."
              : processMessage || "Regenerating shepherding reflection..."}
          </span>
        </div>
      )}

      {incomplete && !isProcessing && (
        <div className="rounded-lg border border-warning/30 bg-warning/10 p-4 @max-2xs:px-2">
          <div className="flex flex-wrap items-start gap-3">
            <AlertCircle
              className="mt-0.5 h-5 w-5 shrink-0 text-warning"
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1 basis-36">
              <p className="text-sm font-medium">
                {entry.aiOutput?.call1
                  ? "Shepherding reflection incomplete"
                  : "Shepherding reflection unavailable"}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                Your entry was saved. We couldn’t finish the reflection.
              </p>
              {actionError && (
                <p className="mt-2 text-xs text-warning" role="alert">
                  {actionError}
                </p>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-3 h-auto min-h-8 max-w-full whitespace-normal"
                onClick={onRetry}
                disabled={isDeleting}
              >
                <RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />
                Retry reflection
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* AI Reflection */}
      {entry.aiOutput?.call1 && (
        <Collapsible open={showReflection} onOpenChange={setShowReflection}>
          <CollapsibleTrigger asChild>
            <Button variant="ghost" size="sm" className="w-full justify-between h-auto min-h-9 whitespace-normal hover:bg-muted/50 hover:text-foreground">
              <span className="flex items-center gap-2 text-primary font-medium">
                <BookOpen className="h-4 w-4" />
                Shepherding Reflection
              </span>
              {showReflection ? <ChevronDown className="h-4 w-4 text-muted-foreground" /> : <ChevronRight className="h-4 w-4 text-muted-foreground" />}
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="mt-3 pl-2 border-l-2 border-primary/20">
            <ReflectionCard call1={entry.aiOutput.call1} call2={entry.aiOutput.call2} />
          </CollapsibleContent>
        </Collapsible>
      )}
    </div>
  );
}

// Allowlist of urgent safety flags matching the LLM prompt
const URGENT_SAFETY_FLAGS = [
  "URGENT_SELF_HARM",
  "URGENT_CHILD_SAFETY",
  "URGENT_VIOLENCE_OR_ABUSE",
  "URGENT_MEDICAL_EMERGENCY",
  "URGENT_OTHER_IMMEDIATE_DANGER",
] as const;

type UrgentSafetyFlag = (typeof URGENT_SAFETY_FLAGS)[number];

const SAFETY_FLAG_MESSAGES: Record<UrgentSafetyFlag, string> = {
  URGENT_SELF_HARM:
    "Possible self-harm concern noted. If you or someone you know is in immediate danger, please contact emergency services or a crisis line immediately.",
  URGENT_CHILD_SAFETY:
    "Possible immediate child safety concern noted. If anyone is in immediate danger, please contact emergency services.",
  URGENT_VIOLENCE_OR_ABUSE:
    "Possible violence or abuse concern noted. If you believe a child is in danger, please contact local authorities or a child protection hotline.",
  URGENT_MEDICAL_EMERGENCY:
    "Possible medical emergency noted. If anyone needs immediate medical attention, please contact emergency services.",
  URGENT_OTHER_IMMEDIATE_DANGER:
    "Possible immediate danger noted. If anyone is in immediate danger, please contact emergency services.",
};

// Reflection Card Component
function ReflectionCard({ call1, call2 }: { call1: KidsCall1Output; call2?: KidsCall2Output | null }) {
  // Safety flag helpers
  const isUrgentSafetyFlag = (flag: string): flag is UrgentSafetyFlag => {
    return URGENT_SAFETY_FLAGS.includes(flag as UrgentSafetyFlag);
  };

  const formatUrgentSafetyFlag = (flag: UrgentSafetyFlag): string => {
    return SAFETY_FLAG_MESSAGES[flag] ?? flag;
  };

  const urgentSafetyFlags = (call1.safetyFlags || []).filter(isUrgentSafetyFlag);

  return (
    <div className="p-4 rounded-lg bg-muted/30 space-y-4">
      {/* Urgent Safety Flags (red notice at top) */}
      {urgentSafetyFlags.length > 0 && (
        <div className="bg-destructive/10 border border-destructive/30 rounded-lg p-4">
          <h4 className="text-sm font-semibold text-destructive mb-2">Important Notice</h4>
          <ul className="space-y-1">
            {urgentSafetyFlags.map((flag, i) => (
              <li key={i} className="text-sm text-destructive">
                {formatUrgentSafetyFlag(flag)}
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="font-medium">{call1.summary}</p>

      {call1.whatMightBeGoingOnInTheHeart.length > 0 && (
        <div>
          <h4 className="text-sm font-medium text-muted-foreground mb-2">
            What might be going on in the heart:
          </h4>
          <ul className="list-disc list-inside space-y-1 text-sm">
            {call1.whatMightBeGoingOnInTheHeart.map((item, i) => (
              <li key={i}>{item}</li>
            ))}
          </ul>
        </div>
      )}

      {call1.gospelConnectionSuggestion && (
        <div className="p-3 rounded-lg bg-accent/10 border border-accent/20">
          <h4 className="text-sm font-medium mb-2">Gospel Connection Suggestion</h4>
          <p className="text-sm italic mb-2">&quot;{call1.gospelConnectionSuggestion.ageAppropriatePhrase}&quot;</p>
          <p className="text-xs text-muted-foreground">
            {call1.gospelConnectionSuggestion.scriptureToShare}: {call1.gospelConnectionSuggestion.explanation}
          </p>
        </div>
      )}

      {call1.parentShepherdingNextSteps.length > 0 && (
        <div>
          <h4 className="text-sm font-medium text-muted-foreground mb-2">Next Steps:</h4>
          <ul className="list-disc list-inside space-y-1 text-sm">
            {call1.parentShepherdingNextSteps.map((step, i) => (
              <li key={i}>{step}</li>
            ))}
          </ul>
        </div>
      )}

      {call1.recommendedResources?.length > 0 && (
        <div>
          <h4 className="text-sm font-medium text-muted-foreground mb-2">Recommended Reading:</h4>
          <ul className="space-y-2 text-sm">
            {call1.recommendedResources.map((resource) => (
              <li key={`${resource.title}-${resource.author}`}>
                <span className="font-medium">{resource.title}</span>
                <span className="text-muted-foreground"> by {resource.author}: {resource.whyItFits}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {call1.scripture.length > 0 && (
        <div>
          <h4 className="text-sm font-medium text-muted-foreground mb-2">Scripture:</h4>
          <div className="space-y-2">
            {call1.scripture.map((s, i) => (
              <div key={i} className="text-sm">
                <span className="font-medium text-accent">
                  <BibleVerse reference={s.reference} />
                </span>
                <span className="text-muted-foreground">: {s.whyItApplies}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {call1.encouragementForParent && (
        <div className="p-3 rounded-lg bg-success/5 border border-success/30">
          <p className="text-sm italic">{call1.encouragementForParent}</p>
        </div>
      )}

      {/* Parent Consistency Note (from call2) */}
      {call2?.parentConsistencyNote && (
        <div>
          <h4 className="text-sm font-medium text-muted-foreground mb-2">Pattern Observation:</h4>
          <p className="text-sm">{call2.parentConsistencyNote}</p>
        </div>
      )}

      {/* Suggested Monthly Vision Adjustments (from call2) */}
      {call2?.suggestedMonthlyVisionAdjustments && call2.suggestedMonthlyVisionAdjustments.length > 0 && (
        <div>
          <h4 className="text-sm font-medium text-muted-foreground mb-2">
            Consider for Monthly Vision:
          </h4>
          <ul className="list-disc list-inside space-y-1 text-sm">
            {call2.suggestedMonthlyVisionAdjustments.map((suggestion, i) => (
              <li key={i}>{suggestion}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Developmental Areas (from call2 tags) */}
      {call2?.tags?.developmentalArea && call2.tags.developmentalArea.length > 0 && (
        <div>
          <h4 className="text-sm font-medium text-muted-foreground mb-2">Developmental Areas:</h4>
          <div className="flex flex-wrap gap-1" role="list" aria-label="Developmental areas observed">
            {call2.tags.developmentalArea.map((area, i) => (
              <Badge key={i} variant="secondary" className="text-xs" role="listitem">
                {area}
              </Badge>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
