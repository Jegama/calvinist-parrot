// app/journal/page.tsx
// Personal Journal - Main page with entry list, composer, and dashboard
"use client";

import { useEffect, useState, useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { z } from "zod";
import { useAuth } from "@/hooks/use-auth";
import { useAutoGrowingTextarea } from "@/hooks/use-auto-growing-textarea";
import { JournalDraftPrompt, JournalDraftStatus, useJournalDraft } from "@/hooks/use-journal-draft";
import { useIsMobile } from "@/hooks/use-mobile";
import { journalHeaders, verifyJournalResponse } from "@/lib/journal-draft";
import { JournalRemovalWarning, JournalSession } from "@/components/journal-session";
import { ProtectedView } from "@/components/ProtectedView";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertCircle,
  BookOpen,
  Calendar,
  ChevronRight,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { ReflectionCard } from "./components/ReflectionCard";
import { SuggestedRequestsPanel } from "./components/SuggestedRequestsPanel";
import { JournalEntryCard } from "./components/JournalEntryCard";
import { RecentFocusSection } from "./components/RecentFocusSection";
import type {
  Call1Output,
  Call2Output,
  Call1aOutput,
  Call1bOutput,
  Call1cOutput,
  JournalGenerationStage,
  JournalGenerationStatus,
} from "@/types/journal";

// Types for journal entries
interface JournalEntry {
  id: string;
  entryDate: string;
  entryText: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  aiOutput: {
    call1: Call1Output | null;
    call2: Call2Output | null;
  } | null;
  generationStatus: JournalGenerationStatus;
}

interface JournalEntriesResponse {
  entries: JournalEntry[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

// Streaming event types - supports parallel call structure
type StreamEvent =
  | { type: "entry_created"; entry: JournalEntry; replayed?: boolean }
  | { type: "progress"; stage: "call1a" | "parallel"; message: string }
  | { type: "call1a_complete"; call1a: Call1aOutput }
  | { type: "call1b_complete"; call1b: Call1bOutput }
  | { type: "call1c_complete"; call1c: Call1cOutput }
  | { type: "call2_complete"; call2: Call2Output }
  | { type: "call1b_error"; message: string }
  | { type: "call1c_error"; message: string }
  | { type: "call2_error"; message: string }
  | {
      type: "done";
      call1: Call1Output;
      call2: Call2Output;
      partial?: boolean;
      failedStages?: JournalGenerationStage[];
    }
  | { type: "error"; message: string };

// API functions
async function fetchEntries(options: RequestInit, page: number, search?: string, tags?: string[]): Promise<JournalEntriesResponse> {
  const params = new URLSearchParams({
    page: String(page),
    limit: "10",
  });
  if (search) params.append("search", search);
  if (tags && tags.length > 0) params.append("tags", tags.join(","));

  const res = verifyJournalResponse(await fetch(`/api/journal/entries?${params}`, options));
  if (!res.ok) throw new Error("Failed to fetch entries");
  return res.json();
}

async function continueInChat(entryId: string): Promise<{ chatId: string }> {
  const res = await fetch(`/api/journal/entries/${entryId}/continue-chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify({}),
  });
  if (!res.ok) throw new Error("Failed to create chat");
  return res.json();
}

async function fetchHouseholdStatus(): Promise<{ hasHousehold: boolean; spaceId?: string }> {
  const res = await fetch(`/api/prayer-tracker/spaces`);
  if (!res.ok) throw new Error("Failed to fetch household status");
  const data = await res.json();
  return { hasHousehold: !!data.space, spaceId: data.space?.id };
}

async function readApiError(response: Response, fallback: string) {
  const body = await response.json().catch(() => null);
  return typeof body?.error === "string" ? body.error : fallback;
}

type ReflectionPatch = Pick<JournalEntry, "generationStatus"> & Partial<Pick<JournalEntry, "aiOutput" | "tags">>;
type StreamedSections = { call1: Partial<Call1Output>; call2?: Call2Output; confirmed?: ReflectionPatch };
type ActiveEntry = JournalEntry & { streamed?: StreamedSections; statusUnknown?: boolean };
const reflectionPollMs = 3000;

async function consumeJournalStream(
  response: Response,
  streamed: StreamedSections,
  onEvent: (event: StreamEvent) => void
) {
  verifyJournalResponse(response);
  if (!response.ok || !response.body) {
    throw new Error(await readApiError(response, "Journal request failed"));
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let receivedTerminalEvent = false;

  const processLine = (line: string) => {
    if (receivedTerminalEvent || !line.trim()) return;
    const event = JSON.parse(line) as StreamEvent;
    // A partial database row includes empty placeholders for unsaved
    // sections. Only the stages this request actually delivered take
    // precedence over the recovered row.
    if (event.type === "call1a_complete") Object.assign(streamed.call1, event.call1a);
    if (event.type === "call1b_complete") Object.assign(streamed.call1, event.call1b);
    if (event.type === "call1c_complete") Object.assign(streamed.call1, event.call1c);
    if (event.type === "call2_complete") streamed.call2 = event.call2;
    onEvent(event);
    if (event.type === "done" || event.type === "error" || (event.type === "entry_created" && event.replayed)) {
      receivedTerminalEvent = true;
    }
  };

  while (true) {
    // Drain normally so the server can release its lease. A disconnect
    // after a terminal receipt cannot undo the confirmed result.
    const { value, done } = await reader.read().catch(error => {
      if (!receivedTerminalEvent) throw error;
      return { done: true, value: undefined };
    });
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

async function requestReprocessEntry(entryId: string, headers: HeadersInit): Promise<Response> {
  return fetch(`/api/journal/entries/${entryId}/reprocess`, {
    method: "POST",
    headers,
    body: JSON.stringify({}),
  });
}

async function deleteEntry(entryId: string) {
  const response = await fetch(`/api/journal/entries/${entryId}`, {
    method: "DELETE",
  });
  if (!response.ok) {
    throw new Error(await readApiError(response, "Failed to delete entry"));
  }
}

function hasGenerationFailure(entry: JournalEntry) {
  return (
    entry.generationStatus === "failed" ||
    entry.generationStatus === "partial"
  );
}

function failedStagesMessage(stages?: JournalGenerationStage[]) {
  if (!stages?.length) {
    return "Some parts of the reflection are missing.";
  }

  const labels: Record<JournalGenerationStage, string> = {
    call1a: "entry summary",
    call1b: "heart reflection",
    call1c: "biblical guidance",
    call2: "tags and prayer suggestions",
  };
  return `Some parts did not finish generating: ${stages.map((stage) => labels[stage]).join(", ")}.`;
}

const personalDraft = z.object({ entryText: z.string() });

export default function JournalPage() {
  return <JournalSession><JournalContent /></JournalSession>;
}

function JournalContent() {
  const { user } = useAuth();
  const router = useRouter();
  const queryClient = useQueryClient();
  const isMobile = useIsMobile(1024);

  // State
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const draft = useJournalDraft({ userId: user?.$id ?? "", kind: "personal", schema: personalDraft });
  const newEntryText = draft.fields?.entryText ?? "";
  const {
    textareaRef: journalEntryTextareaRef,
    handleInput: handleJournalEntryInput,
  } = useAutoGrowingTextarea(newEntryText, {
    minHeight: 200,
    maxHeight: 560,
    maxViewportRatio: 0.42,
    enabled: draft.editing,
  });
  const [activeEntry, setActiveEntry] = useState<ActiveEntry | null>(null);
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);

  // Streaming state - supports progressive loading with partial Call1
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [progress, setStreamProgress] = useState<{ entryId: string; message: string } | null>(null);
  const streamProgress = progress?.entryId === activeEntry?.id ? progress : null;
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const [generationError, setGenerationError] = useState<{
    entryId: string;
    message: string;
  } | null>(null);
  const [reprocessingEntryId, setReprocessingEntryId] = useState<string | null>(null);
  const [pendingDeleteEntry, setPendingDeleteEntry] = useState<JournalEntry | null>(null);
  const [deletingEntryId, setDeletingEntryId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const pendingId = !isSubmitting && activeEntry?.generationStatus === "pending" ? activeEntry.id : null;

  // Queries
  const { data, isLoading, error } = useQuery({
    queryKey: ["journal", "entries", user?.$id, page, search, selectedTags],
    queryFn: async ({ signal }) => fetchEntries(
      { headers: await journalHeaders(user!.$id), signal }, page, search || undefined, selectedTags,
    ),
    enabled: !!user?.$id,
    staleTime: 1000 * 60 * 5, // 5 minutes
    // The selected entry refreshes the list too, including while filtered out.
    refetchInterval: query => !isSubmitting && !pendingId &&
      query.state.data?.entries.some(entry => entry.generationStatus === "pending") ? reflectionPollMs : false,
  });

  // Household status query
  const { data: householdStatus } = useQuery({
    queryKey: ["household", "status", user?.$id],
    queryFn: () => fetchHouseholdStatus(),
    enabled: !!user?.$id,
    staleTime: 1000 * 60 * 5, // 5 minutes
  });

  const startEntry = () => {
    setSubmissionError(null);
    draft.start({ entryText: "" });
  };

  // The same immutable entry may appear on several filtered pages. Keep
  // their reflection state in sync even when a list refetch fails.
  const cacheReflection = useCallback((id: string, patch: ReflectionPatch) => {
    if (!user?.$id) return;
    queryClient.setQueriesData<JournalEntriesResponse>(
      { queryKey: ["journal", "entries", user.$id] },
      list => {
        const target = list?.entries.find(row => row.id === id && row.generationStatus !== "complete");
        if (!list || !target) return undefined;
        return { ...list, entries: list.entries.map(row => row === target ? { ...row, ...patch } : row) };
      },
    );
  }, [queryClient, user?.$id]);

  const finishReflection = useCallback((
    id: string, event: Extract<StreamEvent, { type: "done" }>, streamed: StreamedSections,
  ) => {
    const patch: ReflectionPatch = {
      aiOutput: { call1: event.call1, call2: event.call2 },
      ...(event.call2?.tags && { tags: Object.values(event.call2.tags).flat() }),
      generationStatus: event.partial ? "partial" : "complete",
    };
    setActiveEntry(prev => prev?.id === id ? { ...prev, ...patch } : prev);
    if (!event.partial) {
      streamed.confirmed = patch;
      cacheReflection(id, patch);
    }
    setGenerationError(event.partial ? { entryId: id, message: failedStagesMessage(event.failedStages) } : null);
  }, [cacheReflection]);

  const refreshEntries = useCallback(async (
    id: string, interrupted: boolean, streamed?: StreamedSections, signal?: AbortSignal,
  ) => {
    if (!user?.$id) return;
    const queryKey = ["journal", "entries", user.$id];
    await queryClient.invalidateQueries({ queryKey });
    if (signal?.aborted) return;

    // A failed refetch leaves old data in the cache. Only current responses
    // can say whether a disconnected request still owns the reflection.
    const lists = queryClient.getQueriesData<JournalEntriesResponse>({
      queryKey, type: "active",
      predicate: query => !query.state.isInvalidated && query.state.status === "success",
    });
    let saved = lists.flatMap(([, list]) => list?.entries ?? []).find(entry => entry.id === id);
    if (!saved && interrupted) {
      try {
        const response = verifyJournalResponse(await fetch(`/api/journal/entries/${id}`, {
          cache: "no-store", signal, headers: await journalHeaders(user.$id),
        }));
        if (response.status === 404 && !signal?.aborted) {
          setActiveEntry(prev => prev?.id === id ? null : prev);
          return;
        }
        if (response.ok) saved = await response.json();
      } catch { /* Keep the visible entry and any partial results while offline. */ }
    }
    if (signal?.aborted) return;
    const recovered = saved;
    if (recovered?.id === id && recovered.generationStatus === "complete") {
      cacheReflection(id, { generationStatus: "complete", aiOutput: recovered.aiOutput, tags: recovered.tags });
    } else if (streamed?.confirmed) {
      // A list read begun before completion can still return a partial row.
      cacheReflection(id, streamed.confirmed);
    } else if (recovered?.id === id && recovered.generationStatus === "pending") {
      setGenerationError(prev => prev?.entryId === id ? null : prev);
    }
    setActiveEntry(prev => {
      if (prev?.id !== id || prev.generationStatus === "complete") return prev;
      const delivered = streamed ?? prev.streamed;
      if (recovered?.id !== id || !recovered.generationStatus) {
        return interrupted ? { ...prev, generationStatus: "pending", statusUnknown: true, streamed: delivered } : prev;
      }
      if (recovered.generationStatus === "complete") return recovered;
      const stored = recovered.aiOutput;
      return {
        ...recovered,
        streamed: delivered,
        aiOutput: {
          call1: stored?.call1 ? { ...stored.call1, ...delivered?.call1 } : prev.aiOutput?.call1 ?? null,
          call2: delivered?.call2 ?? stored?.call2 ?? prev.aiOutput?.call2 ?? null,
        },
      };
    });
  }, [queryClient, user?.$id, cacheReflection]);

  useEffect(() => {
    if (!pendingId) return;
    const controller = new AbortController();
    let checking = false;
    const timer = window.setInterval(async () => {
      if (checking) return;
      checking = true;
      try {
        await refreshEntries(pendingId, true, undefined, controller.signal);
      } finally {
        checking = false;
      }
    }, reflectionPollMs);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [pendingId, refreshEntries]);

  const handleSubmitEntry = async () => {
    if (!newEntryText.trim() || !user?.$id || isSubmitting) return;

    setIsSubmitting(true);
    setStreamProgress(null);
    setSubmissionError(null);
    setGenerationError(null);
    let createdEntryId: string | null = null;
    let interrupted = false;
    const streamed: StreamedSections = { call1: {} };

    try {
      const { headers, draftId, confirm } = await draft.prepare();
      const response = await fetch("/api/journal/entries", {
        method: "POST",
        headers,
        body: JSON.stringify({ entryText: newEntryText, draftId }),
      });

      await consumeJournalStream(response, streamed, (event) => {
        if (!createdEntryId && event.type !== "entry_created") {
          throw new Error(event.type === "error" ? event.message : "Please try saving again.");
        }
        switch (event.type) {
          case "entry_created":
            if (typeof event.entry?.id !== "string" || !event.entry.id.trim()) {
              throw new Error("Please try saving again.");
            }
            createdEntryId = event.entry.id;
            confirm();
            setActiveEntry(event.entry);
            if (event.replayed && event.entry.generationStatus === "complete") {
              streamed.confirmed = { generationStatus: "complete", aiOutput: event.entry.aiOutput, tags: event.entry.tags };
              cacheReflection(event.entry.id, streamed.confirmed);
            } else if (!event.replayed) {
              setStreamProgress({ entryId: event.entry.id, message: "Preparing your reflection…" });
            }
            if (isMobile) setMobileDetailOpen(true);
            break;

          case "progress":
            if (createdEntryId) setStreamProgress({ entryId: createdEntryId, message: event.message });
            break;

          case "call1a_complete":
            setActiveEntry(prev => prev?.id === createdEntryId ? {
              ...prev,
              aiOutput: {
                call1: { ...event.call1a } as Call1Output,
                call2: null
              }
            } : prev);
            break;

          case "call1b_complete":
            setActiveEntry(prev => prev?.id === createdEntryId ? {
              ...prev,
              aiOutput: {
                call1: {
                  ...prev.aiOutput?.call1,
                  ...event.call1b
                } as Call1Output,
                call2: prev.aiOutput?.call2 || null
              }
            } : prev);
            break;

          case "call1c_complete":
            setActiveEntry(prev => prev?.id === createdEntryId ? {
              ...prev,
              aiOutput: {
                call1: {
                  ...prev.aiOutput?.call1,
                  ...event.call1c
                } as Call1Output,
                call2: prev.aiOutput?.call2 || null
              }
            } : prev);
            break;

          case "call2_complete":
            setActiveEntry(prev => prev?.id === createdEntryId ? {
              ...prev,
              aiOutput: {
                call1: prev.aiOutput?.call1 || null,
                call2: event.call2
              }
            } : prev);
            break;

          case "call1b_error":
          case "call1c_error":
          case "call2_error":
            break;

          case "done":
            if (createdEntryId) finishReflection(createdEntryId, event, streamed);
            break;

          case "error":
            setActiveEntry(prev => prev?.id === createdEntryId ? {
              ...prev,
              generationStatus: "failed",
            } : prev);
            if (createdEntryId) {
              setGenerationError({
                entryId: createdEntryId,
                message: event.message,
              });
            }
            break;
        }
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to create journal entry";
      if (createdEntryId) {
        interrupted = true;
        setActiveEntry(prev => prev?.id === createdEntryId ? {
          ...prev,
          generationStatus: "failed",
        } : prev);
        setGenerationError({ entryId: createdEntryId, message });
      } else {
        setSubmissionError(message);
      }
    } finally {
      if (createdEntryId) await refreshEntries(createdEntryId, interrupted, streamed);
      setIsSubmitting(false);
      setStreamProgress(null);
    }
  };

  // Continue in chat handler
  const handleContinueInChat = useCallback(async (entryId: string) => {
    if (!user?.$id) return;
    try {
      const result = await continueInChat(entryId);
      queryClient.invalidateQueries({ queryKey: ["chat-list"] });
      router.push(`/${result.chatId}`);
    } catch (err) {
      console.error("Failed to continue in chat:", err);
    }
  }, [user?.$id, queryClient, router]);

  // Reprocess entry handler with streaming
  const handleReprocessEntry = useCallback(async (entry: JournalEntry) => {
    if (!user?.$id || !hasGenerationFailure(entry)) return;

    setIsSubmitting(true);
    setReprocessingEntryId(entry.id);
    setStreamProgress({ entryId: entry.id, message: "Reprocessing entry..." });
    setGenerationError(null);
    setActiveEntry({ ...entry, generationStatus: "pending" });
    if (isMobile) setMobileDetailOpen(true);
    const previousStatus = entry.generationStatus;
    let interrupted = false;
    const streamed: StreamedSections = { call1: {} };

    try {
      const response = await requestReprocessEntry(entry.id, await journalHeaders(user.$id));
      if (response.status === 409) {
        const conflict = await response.clone().json().catch(() => null);
        if (conflict?.generationStatus === "pending") {
          cacheReflection(entry.id, { generationStatus: "pending" });
          return;
        }
        const saved: JournalEntry | undefined = conflict?.entry;
        if (conflict?.generationStatus === "complete" && saved?.id === entry.id && saved.generationStatus === "complete") {
          streamed.confirmed = { generationStatus: "complete", aiOutput: saved.aiOutput, tags: saved.tags };
          cacheReflection(entry.id, streamed.confirmed);
          setActiveEntry(prev => prev?.id === entry.id ? saved : prev);
          return;
        }
      }
      await consumeJournalStream(response, streamed, (event) => {
        switch (event.type) {
          case "entry_created":
            break;

          case "progress":
            setStreamProgress({ entryId: entry.id, message: event.message });
            break;

          case "call1a_complete":
            setActiveEntry(prev => prev?.id === entry.id ? {
              ...prev,
              aiOutput: {
                call1: { ...prev.aiOutput?.call1, ...event.call1a } as Call1Output,
                call2: prev.aiOutput?.call2 ?? null
              }
            } : prev);
            break;

          case "call1b_complete":
            setActiveEntry(prev => prev?.id === entry.id ? {
              ...prev,
              aiOutput: {
                call1: {
                  ...prev.aiOutput?.call1,
                  ...event.call1b
                } as Call1Output,
                call2: prev.aiOutput?.call2 || null
              }
            } : prev);
            break;

          case "call1c_complete":
            setActiveEntry(prev => prev?.id === entry.id ? {
              ...prev,
              aiOutput: {
                call1: {
                  ...prev.aiOutput?.call1,
                  ...event.call1c
                } as Call1Output,
                call2: prev.aiOutput?.call2 || null
              }
            } : prev);
            break;

          case "call2_complete":
            setActiveEntry(prev => prev?.id === entry.id ? {
              ...prev,
              aiOutput: {
                call1: prev.aiOutput?.call1 || null,
                call2: event.call2
              }
            } : prev);
            break;

          case "call1b_error":
          case "call1c_error":
          case "call2_error":
            break;

          case "done":
            finishReflection(entry.id, event, streamed);
            break;

          case "error":
            setActiveEntry(prev => prev?.id === entry.id ? {
              ...prev,
              generationStatus: previousStatus,
            } : prev);
            setGenerationError({ entryId: entry.id, message: event.message });
            break;
        }
      });
    } catch (err) {
      interrupted = true;
      setActiveEntry(prev => prev?.id === entry.id ? {
        ...prev,
        generationStatus: previousStatus,
      } : prev);
      setGenerationError({
        entryId: entry.id,
        message:
          err instanceof Error
            ? err.message
            : "AI processing failed. Please try again.",
      });
    } finally {
      await refreshEntries(entry.id, interrupted, streamed);
      setIsSubmitting(false);
      setReprocessingEntryId(null);
      setStreamProgress(null);
    }
  }, [user?.$id, cacheReflection, finishReflection, refreshEntries, isMobile]);

  const handleDeleteEntry = useCallback(async () => {
    if (!pendingDeleteEntry || deletingEntryId) return;

    const entryId = pendingDeleteEntry.id;
    setDeletingEntryId(entryId);
    setDeleteError(null);

    try {
      await deleteEntry(entryId);
      queryClient.setQueriesData<JournalEntriesResponse>(
        { queryKey: ["journal", "entries"] },
        (current) => {
          if (!current) return current;
          const entries = current.entries.filter((entry) => entry.id !== entryId);
          const removed = entries.length !== current.entries.length;
          const total = removed ? Math.max(0, current.total - 1) : current.total;
          return {
            ...current,
            entries,
            total,
            totalPages: Math.ceil(total / current.limit),
          };
        }
      );
      setActiveEntry((current) => current?.id === entryId ? null : current);
      setGenerationError((current) => current?.entryId === entryId ? null : current);
      setPendingDeleteEntry(null);
      setMobileDetailOpen(false);
      await queryClient.invalidateQueries({ queryKey: ["journal", "entries"] });
    } catch (err) {
      console.error("Failed to delete journal entry:", err);
      setDeleteError(
        err instanceof Error ? err.message : "Failed to delete journal entry"
      );
    } finally {
      setDeletingEntryId(null);
    }
  }, [deletingEntryId, pendingDeleteEntry, queryClient]);

  const handleEntryClick = useCallback((entry: JournalEntry) => {
    setActiveEntry(entry);
    // Clear streaming state when selecting a different entry
    setStreamProgress(null);
    setGenerationError(null);
    if (isMobile) setMobileDetailOpen(true);
  }, [isMobile]);



  useEffect(() => {
    if (!isMobile) {
      setMobileDetailOpen(false);
    }
  }, [isMobile]);

  const renderDetailContent = () => {
    if (!activeEntry) {
      return (
        <Card className="h-full min-h-[300px] flex items-center justify-center">
          <CardContent className="text-center text-muted-foreground">
            <BookOpen className="h-12 w-12 mx-auto mb-4 opacity-50" />
            <p>Select an entry to view its reflection</p>
          </CardContent>
        </Card>
      );
    }

    const activeGenerationFailed = hasGenerationFailure(activeEntry);

    return (
      <>
        {pendingId && (
          <p className="rounded-xl border bg-card p-4 text-sm" role="status">
            {activeEntry.statusUnknown
              ? "Your entry was saved. We couldn’t check the reflection yet. We’ll keep checking."
              : "Your entry was saved. Your reflection is still in progress."}
          </p>
        )}
        {activeGenerationFailed && !streamProgress && (
          <Card className="status--warning">
            <CardContent className="pt-4">
              <div className="flex flex-col items-start justify-between gap-4 sm:flex-row">
                <div>
                  <p className="font-medium text-sm" role="alert">
                    Your entry was saved. We couldn’t finish the reflection.
                  </p>
                  {generationError?.entryId === activeEntry.id && (
                    <p className="mt-1 text-xs opacity-90">{generationError.message}</p>
                  )}
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-2 shrink-0"
                  onClick={() => handleReprocessEntry(activeEntry)}
                  disabled={isSubmitting}
                >
                  {reprocessingEntryId === activeEntry.id ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Processing...
                    </>
                  ) : (
                    <>
                      <RefreshCw className="h-4 w-4" />
                      Retry reflection
                    </>
                  )}
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader className="flex flex-col items-start justify-between gap-3 sm:flex-row">
            <div>
              <p className="text-sm text-muted-foreground">
                {new Date(activeEntry.entryDate).toLocaleDateString("en-US", {
                  weekday: "long",
                  year: "numeric",
                  month: "long",
                  day: "numeric",
                })}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                className="gap-2"
                onClick={() => handleContinueInChat(activeEntry.id)}
                disabled={isSubmitting}
              >
                <MessageSquare className="h-4 w-4" />
                Continue in Chat
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="gap-2 text-destructive hover:bg-destructive/10 hover:text-destructive"
                onClick={() => {
                  setPendingDeleteEntry(activeEntry);
                  setDeleteError(null);
                  if (isMobile) setMobileDetailOpen(false);
                }}
                disabled={isSubmitting || deletingEntryId === activeEntry.id}
              >
                {deletingEntryId === activeEntry.id ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                )}
                Delete Entry
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            <p className="whitespace-pre-wrap">{activeEntry.entryText}</p>
            {activeEntry.tags.length > 0 && (
              <div className="flex flex-wrap gap-1 mt-4">
                {activeEntry.tags.map(tag => (
                  <Badge key={tag} variant="secondary" className="text-xs">
                    {formatTagLabel(tag)}
                  </Badge>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {activeEntry.aiOutput?.call1 || streamProgress ? (
          <ReflectionCard
            call1={activeEntry.aiOutput?.call1 || null}
            isStreaming={!!streamProgress}
            streamMessage={streamProgress?.message}
          />
        ) : null}

        {activeEntry.aiOutput?.call2 ? (
          <SuggestedRequestsPanel
            call2={activeEntry.aiOutput.call2}
            hasHousehold={householdStatus?.hasHousehold ?? false}
            entryId={activeEntry.id}
          />
        ) : streamProgress ? (
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center gap-2">
                <Loader2 className="h-5 w-5 animate-spin text-primary" />
                <CardTitle className="font-serif text-lg">Preparing Suggestions...</CardTitle>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </CardContent>
          </Card>
        ) : null}
      </>
    );
  };

  const authFallback = (
    <Card className="max-w-2xl mx-auto mt-8 mb-8">
      <CardHeader>
        <CardTitle>Personal Journal</CardTitle>
      </CardHeader>
      <CardContent>
        <p>Checking your session… redirecting to login if needed.</p>
      </CardContent>
    </Card>
  );

  if (!user) {
    return <ProtectedView fallback={authFallback} />;
  }

  const showMobileDetail = isMobile && !!activeEntry && mobileDetailOpen;
  return (
    <div className="flex flex-col min-h-[calc(100vh-var(--app-header-height))] bg-background">
      {!showMobileDetail && <JournalRemovalWarning />}
      <main className="flex-1 container mx-auto px-4 sm:px-6 py-8 max-w-6xl">
        {/* Page Header */}
        <header className="mb-8">
          <div className="flex flex-col gap-4 mb-4 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h1 className="text-3xl font-serif font-bold text-foreground mb-2">Personal Journal</h1>
              <p className="text-muted-foreground">Daily reflections with pastoral insight</p>
            </div>
            {!draft.available && (
              <Button
                onClick={startEntry}
                disabled={isSubmitting}
                className="gap-2 w-full sm:w-auto"
              >
                <Plus className="h-4 w-4" />
                Write Today&apos;s Entry
              </Button>
            )}
          </div>
          {draft.available && (
            <div className="mt-4">
              <JournalDraftPrompt draft={draft} title="Resume your journal entry?" />
            </div>
          )}
        </header>

        {/* Dashboard Stats */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
          <Card>
            <CardContent className="pt-4">
              <div className="flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-muted-foreground" />
                <span className="text-sm text-muted-foreground">Total Entries</span>
              </div>
              {data?.total === 0 ? (
                <p className="text-sm text-muted-foreground italic mt-1">Start your first entry above</p>
              ) : (
                <p className="text-2xl font-semibold mt-1">{data?.total || 0}</p>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-4">
              <div className="flex items-center gap-2">
                <Calendar className="h-4 w-4 text-muted-foreground" />
                <span className="text-sm text-muted-foreground">This Month</span>
              </div>
              <p className="text-2xl font-semibold mt-1">
                {data?.entries.filter(e => {
                  const entryDate = new Date(e.entryDate);
                  const now = new Date();
                  return entryDate.getMonth() === now.getMonth() && entryDate.getFullYear() === now.getFullYear();
                }).length || 0}
              </p>
            </CardContent>
          </Card>
          {/* Recent Focus - Keywords and themes from LLM analysis */}
          <RecentFocusSection userId={user.$id} />
        </div>

        {/* Search and Filters */}
        <div className="flex gap-4 mb-6">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search entries..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              className="pl-10 bg-card border-border shadow-xs"
            />
          </div>
          {selectedTags.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setSelectedTags([])}
            >
              Clear filters
            </Button>
          )}
        </div>

        {/* Main Content Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Entry List */}
          <div className="lg:col-span-1 space-y-4">
            <h2 className="text-lg font-semibold">Entries</h2>

            {isLoading ? (
              <div className="flex justify-center py-8">
                <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
              </div>
            ) : error ? (
              <Card>
                <CardContent className="py-8 text-center text-muted-foreground">
                  Failed to load entries
                </CardContent>
              </Card>
            ) : data?.entries.length === 0 ? (
              <Card>
                <CardContent className="py-8 text-center">
                  <BookOpen className="h-12 w-12 mx-auto mb-4 text-muted-foreground opacity-50" />
                  <p className="text-sm font-medium mb-2">No journal entries yet</p>
                  <p className="text-sm text-muted-foreground mb-4 max-w-sm mx-auto">
                    Write about your day, struggles, or growth—get gentle, pastoral reflection to help you see your heart and grow in grace.
                  </p>
                  {!draft.available && (
                    <Button onClick={startEntry} disabled={isSubmitting} variant="default">
                      Start Your First Entry
                    </Button>
                  )}
                </CardContent>
              </Card>
            ) : (
              <>
                {data?.entries.map(row => {
                  const entry = activeEntry?.id === row.id && activeEntry.generationStatus === "pending" ? activeEntry : row;
                  return (
                    <JournalEntryCard
                      key={entry.id}
                      entry={entry}
                      isActive={activeEntry?.id === entry.id}
                      onClick={() => handleEntryClick(entry)}
                      onReprocess={hasGenerationFailure(entry) ? () => handleReprocessEntry(entry) : undefined}
                      isReprocessing={reprocessingEntryId === entry.id}
                    />
                  );
                })}

                {/* Pagination */}
                {data && data.totalPages > 1 && (
                  <div className="flex justify-between items-center pt-4">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={page === 1}
                      onClick={() => setPage(p => p - 1)}
                    >
                      Previous
                    </Button>
                    <span className="text-sm text-muted-foreground">
                      Page {page} of {data.totalPages}
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={page === data.totalPages}
                      onClick={() => setPage(p => p + 1)}
                    >
                      Next
                    </Button>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Detail View */}
          <div className="hidden lg:col-span-2 lg:block space-y-4">
            {renderDetailContent()}
          </div>
        </div>

        {/* Mobile detail dialog */}
        {isMobile && (
          <Dialog open={showMobileDetail} onOpenChange={setMobileDetailOpen}>
            <DialogContent className="max-w-3xl w-[95vw] max-h-[90vh] overflow-y-auto rounded-2xl">
              <DialogHeader className="flex flex-row items-center justify-between space-y-0">
                <DialogTitle className="font-serif text-xl">
                  {activeEntry?.aiOutput?.call1?.title || "Journal Entry"}
                </DialogTitle>
                <DialogDescription className="sr-only">
                  Journal entry details and AI reflection.
                </DialogDescription>
              </DialogHeader>
              {showMobileDetail && <JournalRemovalWarning inline />}
              <div className="space-y-4">{renderDetailContent()}</div>
            </DialogContent>
          </Dialog>
        )}

        <Dialog
          open={!!pendingDeleteEntry}
          onOpenChange={(open) => {
            if (!open && !deletingEntryId) {
              setPendingDeleteEntry(null);
              setDeleteError(null);
            }
          }}
        >
          <DialogContent className="max-w-md rounded-2xl">
            <DialogHeader>
              <DialogTitle>Delete journal entry?</DialogTitle>
              <DialogDescription>
                This permanently deletes the journal entry and its AI reflection. This action cannot be undone.
              </DialogDescription>
            </DialogHeader>

            {pendingDeleteEntry && (
              <p className="line-clamp-3 rounded-lg bg-muted/40 p-3 text-sm text-muted-foreground">
                {pendingDeleteEntry.entryText}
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
                  setPendingDeleteEntry(null);
                  setDeleteError(null);
                }}
                disabled={!!deletingEntryId}
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={handleDeleteEntry}
                disabled={!!deletingEntryId}
              >
                {deletingEntryId ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                    Deleting...
                  </>
                ) : (
                  <>
                    <Trash2 className="mr-2 h-4 w-4" aria-hidden="true" />
                    Delete Entry
                  </>
                )}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Composer Modal/Dialog */}
        <Dialog
          open={draft.editing}
          onOpenChange={(open) => {
            if (!open && !isSubmitting) draft.close();
          }}
        >
          <DialogContent
            className="flex max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-2xl flex-col gap-0 overflow-hidden rounded-2xl p-0 sm:max-h-[90dvh]"
            onCloseAutoFocus={draft.focusResume}
          >
            <DialogHeader className="shrink-0 space-y-4 px-5 pb-0 pt-5 pr-12 text-left sm:px-6 sm:pt-6 sm:pr-12">
              <DialogTitle className="font-serif">
                New Journal Entry
              </DialogTitle>
              <DialogDescription className="text-sm leading-relaxed">
                What is on your heart today? Reflect on circumstances,
                emotions, struggles, or thanksgivings. Consider: What happened?
                How did you respond? What might God be teaching you?
              </DialogDescription>
            </DialogHeader>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4 sm:px-6">
              {submissionError && (
                <div
                  className="status--warning mb-4 flex items-start gap-3 rounded-lg p-3"
                  role="alert"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <div>
                    <p className="text-sm font-medium">We couldn’t confirm the save.</p>
                    <p className="mt-1 text-xs opacity-90">{submissionError}</p>
                  </div>
                </div>
              )}
              <Textarea
                ref={journalEntryTextareaRef}
                placeholder="Write your journal entry..."
                value={newEntryText}
                onInput={handleJournalEntryInput}
                onChange={(e) => draft.update({ entryText: e.target.value })}
                className="min-h-[200px] max-h-[42dvh] resize-none overflow-y-hidden"
                disabled={isSubmitting}
              />
              <JournalDraftStatus draft={draft} disabled={isSubmitting} />
              <p className="mt-2 text-xs text-muted-foreground">
                Tip: Reflect on what happened, how you responded, and what God
                might be teaching you
              </p>
              {newEntryText.length === 0 && (
                <details className="mt-4 text-sm">
                  <summary className="cursor-pointer text-muted-foreground transition-colors hover:text-foreground">
                    Need help getting started?
                  </summary>
                  <ul className="ml-4 mt-2 list-disc space-y-1 text-muted-foreground">
                    <li>What happened today that stood out?</li>
                    <li>How did you feel or respond?</li>
                    <li>Where did you see God&apos;s hand?</li>
                    <li>What are you struggling with?</li>
                  </ul>
                </details>
              )}
            </div>

            <DialogFooter className="shrink-0 flex-row justify-end gap-2 border-t bg-background px-5 py-4 sm:px-6 sm:space-x-0">
              <Button
                variant="outline"
                className="flex-1 sm:flex-none"
                onClick={() => draft.close()}
                disabled={isSubmitting}
              >
                Close
              </Button>
              <Button
                className="flex-1 sm:flex-none"
                onClick={handleSubmitEntry}
                disabled={!newEntryText.trim() || isSubmitting}
              >
                {isSubmitting ? (
                  <>
                    <Loader2
                      className="mr-2 h-4 w-4 animate-spin"
                      aria-hidden="true"
                    />
                    Saving...
                  </>
                ) : (
                  <>
                    Save Entry
                    <ChevronRight
                      className="ml-1 h-4 w-4"
                      aria-hidden="true"
                    />
                  </>
                )}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </main>
    </div>
  );
}

// Helper functions
function formatTagLabel(tag: string): string {
  // Convert "category:Value" to just "Value"
  const parts = tag.split(":");
  return parts.length > 1 ? parts[1] : tag;
}
