// app/journal/page.tsx
// Personal Journal - Main page with entry list, composer, and dashboard
"use client";

import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useCallback } from "react";
import { type QueryFilters, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { z } from "zod";
import { useAuth } from "@/hooks/use-auth";
import { inJournalDisplayPilot } from "@/lib/analytics/journal-display-window";
import { recordChatContinuation } from "@/lib/chat-list";
import { useAutoGrowingTextarea } from "@/hooks/use-auto-growing-textarea";
import { JournalDraftPrompt, JournalDraftStatus, useJournalDraft } from "@/hooks/use-journal-draft";
import { useIsMobile } from "@/hooks/use-mobile";
import { journalHeaders, verifyJournalResponse } from "@/lib/journal-draft";
import { journalWordError } from "@/lib/journal-words";
import { JournalSaveInfo } from "@/components/journal-save-info";
import { JournalRemovalWarning, JournalSession } from "@/components/journal-session";
import { ProtectedView } from "@/components/ProtectedView";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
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
import { JournalEntryCard, JournalTags } from "./components/JournalEntryCard";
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
type ReflectionAttempt = {
  id: string;
  saved: JournalEntry["aiOutput"];
  call1: Partial<Call1Output>;
  confirmed?: ReflectionPatch;
};
type ActiveEntry = JournalEntry & {
  progress?: string;
  error?: string;
  preview?: Call2Output;
  unseen?: boolean;
  statusUnknown?: boolean;
};
const reflectionPollMs = 3000;

async function consumeJournalStream(
  response: Response,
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

// Rotation and text zoom can hide the focused control without another focus event.
function keepDraftFocusVisible(panel: HTMLDivElement | null) {
  if (!panel || typeof ResizeObserver === "undefined") return;
  const observer = new ResizeObserver(() => {
    const control = document.activeElement;
    if (!panel.contains(control)) return;
    if (control instanceof HTMLTextAreaElement) {
      // Leave the writer's scroll position alone while the field is visible.
      const bounds = panel.getBoundingClientRect();
      const field = control.getBoundingClientRect();
      if (field.bottom > bounds.top && field.top < bounds.bottom) return;
    } else if (!(control instanceof HTMLButtonElement)) {
      return;
    }
    control.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
  observer.observe(panel);
  return () => observer.disconnect();
}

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
  const filtered = !!search.trim() || selectedTags.length > 0;
  const searchInput = useRef<HTMLInputElement>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const closingEntry = useRef<string | null>(null);
  const draft = useJournalDraft({ userId: user?.$id ?? "", kind: "personal", schema: personalDraft });
  const newEntryText = draft.fields?.entryText ?? "";
  const wordError = journalWordError(newEntryText);
  const {
    textareaRef: journalEntryTextareaRef,
    handleInput: handleJournalEntryInput,
  } = useAutoGrowingTextarea(newEntryText, {
    minHeight: 200,
    maxHeight: 560,
    maxViewportRatio: 0.42,
    enabled: draft.editing,
  });
  // A stream can finish after another entry was selected, even after that
  // entry started a retry of its own. Only user actions change selection.
  const [view, setView] = useState<{
    selected: JournalEntry | null;
    reflections: Map<string, ActiveEntry>;
  }>({ selected: null, reflections: new Map() });
  // A desktop detail can sit behind the editor. On a phone it would open
  // a second modal over the draft and steal focus from the writer.
  if (isMobile && draft.editing && view.selected) {
    setView({ ...view, selected: null });
  }
  const attempts = useRef(new Map<string, ReflectionAttempt>());
  const activeEntry: ActiveEntry | null = view.selected && (view.reflections.get(view.selected.id) ?? view.selected);
  const streamProgress = activeEntry?.progress;
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const submissionAlert = useRef<HTMLDivElement>(null);
  const [pendingDeleteEntry, setPendingDeleteEntry] = useState<JournalEntry | null>(null);
  const [deletingEntryId, setDeletingEntryId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const visibleId = draft.editing || pendingDeleteEntry ? undefined : activeEntry?.id;
  const originalVisit = useRef<{ id?: string } | null>(null);
  const displayed = useRef(new Set<string>());

  // JournalSession hides the whole Activity on blur or backgrounding, even
  // before entry_created arrives. A later receipt cannot restore that visit.
  useLayoutEffect(() => () => { originalVisit.current = null; }, []);
  useLayoutEffect(() => {
    if (originalVisit.current?.id !== visibleId) originalVisit.current = null;
  }, [visibleId]);

  // Temporary first-reflection check. The server selects the eligible entry.
  // Attach only to the completed reflection, including the mobile portal.
  const observeDisplay = useCallback((node: HTMLDivElement | null) => {
    if (!node || !visibleId || displayed.current.has(visibleId) ||
        !inJournalDisplayPilot(user?.registration) || typeof IntersectionObserver === "undefined") return;
    let active = true;
    const observer = new IntersectionObserver(([entry]) => {
      if (!active || !entry.isIntersecting || entry.intersectionRatio < 0.01 ||
          document.visibilityState !== "visible" || !inJournalDisplayPilot(user?.registration)) return;
      active = false;
      observer.disconnect();
      displayed.current.add(visibleId);
      const visit = originalVisit.current?.id === visibleId ? "original" : "return";
      void fetch(`/api/journal/entries/${visibleId}/display`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ visit }), keepalive: true,
      }).catch(() => { /* Missing observations must not interrupt the journal. */ });
    }, { threshold: 0.01 });
    observer.observe(node);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [visibleId, user?.registration]);

  const pending = Array.from(view.reflections.values()).filter(entry =>
    entry.generationStatus === "pending" && !entry.progress);
  const polling = pending.length > 0;

  const entriesKey = ["journal", "entries", user?.$id];
  const { data, isLoading, error } = useQuery({
    queryKey: [...entriesKey, page, search.trim(), selectedTags],
    meta: { filtered },
    queryFn: async ({ signal }) => {
      const knownReceipts = new Set(Array.from(attempts.current.values(), attempt => attempt.confirmed));
      const result = await fetchEntries(
        { headers: await journalHeaders(user!.$id), signal }, page, search.trim(), selectedTags,
      );
      // A stream started before a remount can finish in another cached
      // list while this page or search is still reading a pending row.
      const cached = queryClient.getQueriesData<JournalEntriesResponse>({ queryKey: entriesKey })
        .flatMap(([, list]) => list?.entries ?? []);
      for (const row of result.entries) {
        if (row.generationStatus === "complete") continue;
        const confirmed = cached.find(entry => entry.id === row.id && entry.generationStatus === "complete")
          ?? attempts.current.get(row.id)?.confirmed;
        // Only a read started after a partial receipt can identify a retry in another tab.
        if (confirmed && (confirmed.generationStatus === "complete" || !knownReceipts.has(confirmed))) {
          Object.assign(row, confirmed);
        }
      }
      return result;
    },
    enabled: !!user?.$id,
    staleTime: 1000 * 60 * 5, // 5 minutes
    // Entries the reader never opened need only the list's own refresh.
    refetchInterval: query => !polling && query.state.data?.entries.some(entry =>
      entry.generationStatus === "pending" && !view.reflections.has(entry.id)) ? reflectionPollMs : false,
  });

  // Household status query
  const { data: householdStatus } = useQuery({
    queryKey: ["household", "status", user?.$id],
    queryFn: () => fetchHouseholdStatus(),
    enabled: !!user?.$id,
    staleTime: 1000 * 60 * 5, // 5 minutes
  });

  useEffect(() => {
    // The disabled Save button can lose focus while the error is above the editor.
    if (!submissionError) return;
    const alert = submissionAlert.current;
    alert?.focus({ preventScroll: true });
    alert?.scrollIntoView?.({ block: "start", inline: "nearest" });
  }, [submissionError]);

  const startEntry = () => {
    setSubmissionError(null);
    draft.start({ entryText: "" });
  };

  const refresh = async (filter: QueryFilters) => {
    await queryClient.cancelQueries(filter);
    await queryClient.invalidateQueries(filter);
  };
  const refreshFocus = () => refresh({ queryKey: ["journal", "focus", user?.$id] });

  // A list reopened before the server confirmed the save or retry may
  // still be reading the empty or failed state. Refresh it at confirmation.
  const refreshLists = () => refresh({ queryKey: entriesKey });
  // The title becomes searchable later in the stream.
  const refreshSearches = () => refresh({
    queryKey: entriesKey, predicate: query => query.meta?.filtered === true,
  });

  // The same immutable entry may appear on several filtered pages. Keep
  // their reflection state in sync even when a list refetch fails.
  const cacheReflection = (id: string, patch: ReflectionPatch) => {
    if (!user?.$id) return;
    queryClient.setQueriesData<JournalEntriesResponse>(
      { queryKey: entriesKey },
      list => {
        const target = list?.entries.find(row => row.id === id && row.generationStatus !== "complete");
        if (!list || !target) return undefined;
        return { ...list, entries: list.entries.map(row => row === target ? { ...row, ...patch } : row) };
      },
    );
  };

  // The same entry can have multiple attempts. A late read, stream event or
  // cleanup from an earlier one must not replace the new attempt’s state.
  const startReflection = (entry: JournalEntry, progress?: string, select = true) => {
    const previous = attempts.current.get(entry.id);
    // A retry can retain saved sections, never another attempt’s preview.
    const saved = progress && previous ? previous.saved : entry.aiOutput;
    const attempt: ReflectionAttempt = { id: entry.id, saved, call1: {} };
    attempts.current.set(entry.id, attempt);
    const initial: ActiveEntry = progress ? {
      ...entry, aiOutput: saved, generationStatus: "pending", progress,
      error: undefined, unseen: false, statusUnknown: false, preview: undefined,
    } : entry;
    setView(current => ({
      selected: select ? entry : current.selected,
      reflections: new Map(current.reflections).set(entry.id, initial),
    }));
    return attempt;
  };

  const updateReflection = (attempt: ReflectionAttempt, update: (entry: ActiveEntry) => ActiveEntry) => {
    const { id } = attempt;
    if (attempts.current.get(id) !== attempt) return;
    setView(current => {
      const previous = current.reflections.get(id);
      if (!previous) return current;
      const entry = update(previous);
      if (entry === previous) return current;
      const unseen = current.selected?.id !== id && entry.generationStatus !== "pending" &&
        (previous.unseen || previous.generationStatus !== entry.generationStatus);
      return { ...current, reflections: new Map(current.reflections).set(id, { ...entry, unseen }) };
    });
  };

  const forgetEntry = (id: string) => {
    attempts.current.delete(id);
    setView(current => {
      const reflections = new Map(current.reflections);
      reflections.delete(id);
      return { selected: current.selected?.id === id ? null : current.selected, reflections };
    });
  };

  // A late stream update can change the title, but should never move focus.
  useEffect(() => {
    if (activeEntry?.id) {
      closingEntry.current = null;
      detailHeading.current?.focus();
    }
  }, [activeEntry?.id, isMobile]);

  const returnToList = () => {
    const id = closingEntry.current;
    if (!id) return;
    closingEntry.current = null;
    (document.getElementById(`journal-title-${id}`) ?? searchInput.current)?.focus();
  };

  const closeEntry = () => {
    closingEntry.current = activeEntry?.id ?? null;
    setView(current => ({ ...current, selected: null }));
    // A dialog releases its focus trap asynchronously, after it closes.
    if (!isMobile) returnToList();
  };

  const handleEntryClick = (entry: JournalEntry) => {
    if (activeEntry?.id === entry.id) detailHeading.current?.focus();
    if (entry.generationStatus !== "complete" && !attempts.current.has(entry.id)) {
      startReflection(entry);
      return;
    }
    setView(current => {
      const reflection = current.reflections.get(entry.id);
      const reflections = reflection?.unseen
        ? new Map(current.reflections).set(entry.id, { ...reflection, unseen: false })
        : current.reflections;
      return { selected: entry, reflections };
    });
  };

  const confirmReflection = (attempt: ReflectionAttempt, patch: ReflectionPatch) => {
    if (attempts.current.get(attempt.id) !== attempt) return;
    if (!attempt.confirmed) void refreshFocus();
    attempt.confirmed = patch;
    cacheReflection(attempt.id, patch);
  };

  // A prior visit or another tab can finish a reflection or retry a failure.
  // Only follow entries that the reader opened or started here.
  const reconcileSaved = useEffectEvent((entries: JournalEntry[]) => {
    for (const entry of entries) {
      const previous = view.reflections.get(entry.id);
      if (!previous || previous.generationStatus === "complete") continue;
      if (previous.generationStatus === "pending" && entry.generationStatus !== "complete") continue;
      if (entry.generationStatus === "pending") {
        startReflection(entry, undefined, false);
      } else if (entry.generationStatus === "complete" ||
        (entry.generationStatus === "partial" &&
          (previous.generationStatus === "failed" || entry.updatedAt > previous.updatedAt))) {
        const attempt = attempts.current.get(entry.id);
        if (!attempt) continue;
        attempt.saved = entry.aiOutput;
        confirmReflection(attempt, { generationStatus: entry.generationStatus, aiOutput: entry.aiOutput, tags: entry.tags });
        updateReflection(attempt, () => entry);
      }
    }
  });
  useEffect(() => {
    if (data) reconcileSaved(data.entries);
  }, [data]);

  const receiveSection = (attempt: ReflectionAttempt, event: StreamEvent) => {
    if (attempts.current.get(attempt.id) !== attempt || attempt.confirmed) return;
    switch (event.type) {
      case "progress":
        updateReflection(attempt, entry => ({ ...entry, progress: event.message }));
        break;
      case "call1a_complete":
      case "call1b_complete":
      case "call1c_complete": {
        if (event.type === "call1a_complete") void refreshSearches();
        const section = event.type === "call1a_complete" ? event.call1a
          : event.type === "call1b_complete" ? event.call1b : event.call1c;
        Object.assign(attempt.call1, section);
        updateReflection(attempt, entry => ({
          ...entry,
          aiOutput: {
            call1: { ...entry.aiOutput?.call1, ...section } as Call1Output,
            call2: entry.aiOutput?.call2 ?? null,
          },
        }));
        break;
      }
      case "call2_complete":
        // Suggestions arrive before the final database write. Only a receipt
        // or readback can make them available to the household.
        updateReflection(attempt, entry => ({ ...entry, preview: event.call2 }));
        break;
      case "done": {
        const patch: ReflectionPatch = {
          aiOutput: { call1: event.call1, call2: event.call2 },
          ...(event.call2?.tags && { tags: Object.values(event.call2.tags).flat() }),
          generationStatus: event.partial ? "partial" : "complete",
        };
        attempt.saved = patch.aiOutput ?? null;
        confirmReflection(attempt, patch);
        updateReflection(attempt, entry => ({
          ...entry, ...patch, progress: undefined, preview: undefined,
          error: event.partial ? failedStagesMessage(event.failedStages) : undefined,
        }));
        break;
      }
      case "error":
        updateReflection(attempt, entry => ({
          ...entry, progress: undefined, preview: undefined, error: event.message,
          generationStatus: attempt.saved?.call1 ? "partial" : "failed",
        }));
        break;
    }
  };

  const interruptedReflection = (attempt: ReflectionAttempt, message: string) => {
    if (attempt.confirmed) return;
    // A disconnected reader cannot tell whether the server is still working.
    // Do not enable a retry until the saved status confirms a failure.
    updateReflection(attempt, entry => ({
      ...entry, preview: undefined, error: message, progress: "Checking reflection status…",
    }));
  };

  // A newly opened filter may still be loading its first page. TanStack
  // otherwise reuses that older read after a generation or deletion.
  const cancelEarlierReads = () => queryClient.cancelQueries({
    queryKey: entriesKey, type: "active", fetchStatus: "fetching",
  });

  const refreshEntries = async (
    attempt: ReflectionAttempt, interrupted: boolean, signal?: AbortSignal,
  ) => {
    if (!user?.$id) return;
    const { id } = attempt;
    const stale = () => signal?.aborted || attempts.current.get(id) !== attempt;
    if (stale()) return;
    if (!signal) {
      await cancelEarlierReads();
      if (stale()) return;
    }
    await queryClient.invalidateQueries({ queryKey: entriesKey }, { cancelRefetch: !signal });
    if (stale()) return;

    // A failed refetch leaves old data in the cache. Only current responses
    // can say whether a disconnected request still owns the reflection.
    const lists = queryClient.getQueriesData<JournalEntriesResponse>({
      queryKey: entriesKey, type: "active",
      predicate: query => !query.state.isInvalidated && query.state.status === "success",
    });
    let saved = lists.flatMap(([, list]) => list?.entries ?? []).find(entry => entry.id === id);
    if (!saved && interrupted) {
      try {
        const response = verifyJournalResponse(await fetch(`/api/journal/entries/${id}`, {
          cache: "no-store", signal, headers: await journalHeaders(user.$id),
        }));
        if (stale()) return;
        if (response.status === 404) {
          forgetEntry(id);
          return;
        }
        if (response.ok) saved = await response.json();
      } catch { /* Keep the visible entry and any partial results while offline. */ }
    }
    if (stale()) return;
    const recovered = saved;
    if (recovered?.id === id && recovered.generationStatus === "complete") {
      confirmReflection(attempt, { generationStatus: "complete", aiOutput: recovered.aiOutput, tags: recovered.tags });
      updateReflection(attempt, () => recovered);
      return;
    }
    if (attempt.confirmed) {
      // A fresh list can already contain another tab’s next attempt.
      // Let reconcileSaved follow that pending or newer partial result.
      if (attempt.confirmed.generationStatus === "complete" || !recovered || recovered.generationStatus === "failed") {
        cacheReflection(id, attempt.confirmed);
      }
      return;
    }
    if (recovered?.id === id) attempt.saved = recovered.aiOutput;
    updateReflection(attempt, prev => {
      if (recovered?.id !== id || !recovered.generationStatus) {
        return interrupted ? { ...prev, generationStatus: "pending", progress: undefined, statusUnknown: true } : prev;
      }
      const stored = recovered.aiOutput;
      return {
        ...recovered,
        error: hasGenerationFailure(recovered) ? prev.error : undefined,
        aiOutput: {
          // Partial rows include placeholders. Preserve only fields delivered
          // by this attempt, and always take suggestions from the saved row.
          call1: stored?.call1 ? { ...stored.call1, ...attempt.call1 } : prev.aiOutput?.call1 ?? null,
          call2: stored?.call2 ?? null,
        },
      };
    });
  };

  const checkPending = useEffectEvent(async (signal: AbortSignal) => {
    await Promise.all(pending.map(entry => {
      const attempt = attempts.current.get(entry.id);
      if (attempt) return refreshEntries(attempt, true, signal);
    }));
  });

  useEffect(() => {
    if (!polling) return;
    const controller = new AbortController();
    let checking = false;
    const timer = window.setInterval(async () => {
      if (checking) return;
      checking = true;
      try {
        await checkPending(controller.signal);
      } finally {
        checking = false;
      }
    }, reflectionPollMs);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [polling]);

  const handleSubmitEntry = async () => {
    if (wordError || !user?.$id || isSubmitting) return;
    setIsSubmitting(true);
    setSubmissionError(null);
    const visit: { id?: string } = {};
    originalVisit.current = visit;
    let attempt: ReflectionAttempt | undefined;
    let interrupted = false;
    try {
      const { headers, draftId, confirm } = await draft.prepare();
      const response = await fetch("/api/journal/entries", {
        method: "POST",
        headers,
        body: JSON.stringify({ entryText: newEntryText, draftId }),
      });
      await consumeJournalStream(response, event => {
        if (attempt) {
          receiveSection(attempt, event);
          return;
        }
        if (event.type !== "entry_created" || typeof event.entry?.id !== "string" || !event.entry.id.trim()) {
          throw new Error(event.type === "error" ? event.message : "Please try saving again.");
        }
        if (!event.replayed) visit.id = event.entry.id;
        confirm();
        void refreshFocus();
        void refreshLists();
        setIsSubmitting(false);
        attempt = startReflection(event.entry, event.replayed ? undefined : "Preparing your reflection…");
        if (event.replayed && event.entry.generationStatus === "complete") {
          confirmReflection(attempt, { generationStatus: "complete", aiOutput: event.entry.aiOutput, tags: event.entry.tags });
        }
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to create journal entry";
      if (attempt) {
        interrupted = true;
        interruptedReflection(attempt, message);
      } else {
        setSubmissionError(message);
      }
    } finally {
      if (attempt) await refreshEntries(attempt, interrupted);
      else setIsSubmitting(false);
    }
  };

  // Continue in chat handler
  const handleContinueInChat = useCallback(async (entryId: string) => {
    if (!user?.$id) return;
    try {
      const result = await continueInChat(entryId);
      recordChatContinuation(queryClient, result.chatId);
      router.push(`/${result.chatId}`);
    } catch (err) {
      console.error("Failed to continue in chat:", err);
    }
  }, [user?.$id, queryClient, router]);

  const handleReprocessEntry = async (entry: JournalEntry) => {
    if (!user?.$id || !hasGenerationFailure(entry)) return;
    if (activeEntry?.id === entry.id) detailHeading.current?.focus();
    const attempt = startReflection(entry, "Preparing your reflection…");
    let interrupted = false;
    try {
      const response = await requestReprocessEntry(entry.id, await journalHeaders(user.$id));
      if (response.status === 409) {
        // Another session already owns or finished this generation.
        const conflict = await response.clone().json().catch(() => null);
        if (attempts.current.get(entry.id) !== attempt || attempt.confirmed) return;
        if (conflict?.generationStatus === "pending") {
          cacheReflection(entry.id, { generationStatus: "pending" });
          updateReflection(attempt, current => ({ ...current, progress: undefined }));
          return;
        }
        const saved: JournalEntry | undefined = conflict?.entry;
        if (conflict?.generationStatus === "complete" && saved?.id === entry.id && saved.generationStatus === "complete") {
          confirmReflection(attempt, { generationStatus: "complete", aiOutput: saved.aiOutput, tags: saved.tags });
          updateReflection(attempt, () => saved);
          return;
        }
      }
      if (response.ok) void refreshLists();
      await consumeJournalStream(response, event => receiveSection(attempt, event));
    } catch (err) {
      interrupted = true;
      interruptedReflection(attempt, err instanceof Error ? err.message : "AI processing failed. Please try again.");
    } finally {
      await refreshEntries(attempt, interrupted);
    }
  };

  const handleDeleteEntry = async () => {
    if (!pendingDeleteEntry || deletingEntryId) return;

    const entryId = pendingDeleteEntry.id;
    setDeletingEntryId(entryId);
    setDeleteError(null);

    try {
      await deleteEntry(entryId);
      await cancelEarlierReads();
      queryClient.setQueriesData<JournalEntriesResponse>(
        { queryKey: entriesKey },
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
      forgetEntry(entryId);
      setPendingDeleteEntry(null);
      void refreshFocus();
      await queryClient.invalidateQueries({ queryKey: entriesKey });
    } catch (err) {
      console.error("Failed to delete journal entry:", err);
      setDeleteError(
        err instanceof Error ? err.message : "Failed to delete journal entry"
      );
    } finally {
      setDeletingEntryId(null);
    }
  };

  const notices = Array.from(view.reflections.values()).map(entry => {
    if (activeEntry?.id === entry.id || (!entry.unseen && entry.generationStatus !== "pending")) return null;
    const when = new Date(entry.entryDate).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
    const title = entry.aiOutput?.call1?.title || when;
    const status = entry.generationStatus === "pending" ? `Preparing your reflection for ${when}…`
      : hasGenerationFailure(entry) ? `Reflection incomplete for ${title}` : `Reflection ready for ${title}`;
    return (
      <div key={entry.id} className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-3">
        <p id={`reflection-${entry.id}`} role="status" className="min-w-36 flex-1 break-words text-sm">{status}</p>
        <Button variant="outline" className="min-h-11" aria-describedby={`reflection-${entry.id}`}
          onClick={() => handleEntryClick(entry)}>
          View entry
        </Button>
      </div>
    );
  }).filter(Boolean);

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
    const suggestions = activeEntry.preview ?? activeEntry.aiOutput?.call2;

    return (
      <>
        {activeEntry.generationStatus === "pending" && !streamProgress && (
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
                  {activeEntry.error && (
                    <p className="mt-1 text-xs">{activeEntry.error}</p>
                  )}
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-2 shrink-0"
                  onClick={() => handleReprocessEntry(activeEntry)}
                >
                  <RefreshCw className="h-4 w-4" />
                  Retry reflection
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
                disabled={!!streamProgress}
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
                }}
                disabled={!!streamProgress || deletingEntryId === activeEntry.id}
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
            <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{activeEntry.entryText}</p>
            <JournalTags tags={activeEntry.tags} />
          </CardContent>
        </Card>

        {activeEntry.aiOutput?.call1 || streamProgress ? (
          <ReflectionCard
            ref={activeEntry.generationStatus === "complete" && activeEntry.aiOutput?.call1 ? observeDisplay : undefined}
            call1={activeEntry.aiOutput?.call1 || null}
            isStreaming={!!streamProgress}
            streamMessage={streamProgress}
          />
        ) : null}

        {suggestions ? (
          <SuggestedRequestsPanel
            key={activeEntry.id}
            call2={suggestions}
            preview={!!activeEntry.preview}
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

  const showMobileDetail = isMobile && !!activeEntry && !pendingDeleteEntry;
  const detailTitle = activeEntry?.aiOutput?.call1?.title || "Journal Entry";
  return (
    <div className="flex flex-col min-h-[calc(100vh-var(--app-header-height))] bg-background">
      {!showMobileDetail && <JournalRemovalWarning />}
      <main className="@container flex-1 container mx-auto px-4 sm:px-6 py-8 max-w-6xl [overflow-wrap:anywhere]">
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
                className="h-auto min-h-9 gap-2 w-full whitespace-normal sm:w-auto"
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
        <div className="grid grid-cols-1 @2xs:grid-cols-2 @2xl:grid-cols-4 gap-4 mb-6">
          <Card>
            <CardContent className="pt-4">
              <div className="flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-muted-foreground" />
                <span className="text-sm text-muted-foreground">{filtered ? "Matching entries" : "Total Entries"}</span>
              </div>
              <p className="text-2xl font-semibold mt-1">{data?.total ?? "–"}</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="pt-4">
              <div className="flex items-center gap-2">
                <Calendar className="h-4 w-4 text-muted-foreground" />
                <span className="text-sm text-muted-foreground">
                  This month{(filtered || page > 1 || (data?.totalPages ?? 0) > 1) && ` · Page ${page}`}
                </span>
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
        <div className="flex flex-wrap gap-2 mb-6">
          <div className="relative min-w-0 flex-1 basis-40">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              ref={searchInput}
              aria-label="Search titles and entries"
              placeholder="Search titles and entries"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              className="h-11 pl-10 bg-card shadow-xs"
            />
          </div>
          {(search || selectedTags.length > 0) && (
            <Button
              variant="outline"
              className="min-h-11"
              onClick={() => {
                setSearch("");
                setSelectedTags([]);
                setPage(1);
                searchInput.current?.focus();
              }}
            >
              Clear search
            </Button>
          )}
        </div>

        {!showMobileDetail && notices.length > 0 && <div className="mb-4 space-y-2">{notices}</div>}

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
            ) : data?.entries.length === 0 && data.total > 0 ? (
              <Button variant="outline" className="h-auto min-h-9 whitespace-normal" onClick={() => setPage(1)}>Return to the first page</Button>
            ) : data?.entries.length === 0 && filtered ? (
              <p role="status" className="py-8 text-center text-sm">No entries match your search.</p>
            ) : data?.entries.length === 0 && !activeEntry && !view.reflections.size ? (
              <Card>
                <CardContent className="py-8 text-center">
                  <BookOpen className="h-12 w-12 mx-auto mb-4 text-muted-foreground opacity-50" />
                  <p className="text-sm font-medium mb-2">No journal entries yet</p>
                  <p className="text-sm text-muted-foreground mb-4 max-w-sm mx-auto">
                    Write about your day, struggles, or growth—get gentle, pastoral reflection to help you see your heart and grow in grace.
                  </p>
                  {!draft.available && (
                    <Button onClick={startEntry} disabled={isSubmitting} className="h-auto min-h-9 max-w-full whitespace-normal">
                      Start Your First Entry
                    </Button>
                  )}
                </CardContent>
              </Card>
            ) : (
              <>
                {data?.entries.map(row => {
                  const reflection = view.reflections.get(row.id);
                  const entry = reflection?.progress ? { ...row, generationStatus: "pending" as const } : reflection ?? row;
                  return (
                    <JournalEntryCard
                      key={entry.id}
                      entry={entry}
                      isActive={activeEntry?.id === entry.id}
                      onClick={() => handleEntryClick(entry)}
                      onReprocess={hasGenerationFailure(entry) ? () => handleReprocessEntry(entry) : undefined}
                    />
                  );
                })}

                {/* Pagination */}
                {data && data.totalPages > 1 && (
                  <div className="flex flex-wrap justify-between items-center gap-2 pt-4">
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
          {!isMobile && (
            <section
              className="hidden min-w-0 space-y-4 [overflow-wrap:anywhere] lg:col-span-2 lg:block"
              aria-labelledby={activeEntry ? "entry-title" : undefined}
              onKeyDown={event => {
                if (event.key === "Escape" && !event.defaultPrevented && activeEntry) closeEntry();
              }}
            >
              {activeEntry && (
                <div className="flex items-center justify-between gap-3">
                  <h2 id="entry-title" ref={detailHeading} tabIndex={-1} className="font-serif text-xl font-semibold">
                    {detailTitle}
                  </h2>
                  <Button variant="outline" className="min-h-11" onClick={closeEntry}>Close entry</Button>
                </div>
              )}
              {renderDetailContent()}
            </section>
          )}
        </div>

        {/* Mobile detail dialog */}
        {isMobile && (
          <Dialog open={showMobileDetail} onOpenChange={open => {
            if (!open) closeEntry();
          }}>
            <DialogContent
              className="flex max-h-[90dvh] w-[95vw] max-w-3xl flex-col overflow-hidden rounded-2xl p-0 [overflow-wrap:anywhere] [&>button]:right-2 [&>button]:top-2 [&>button]:grid [&>button]:size-11 [&>button]:place-items-center"
              onOpenAutoFocus={event => {
                event.preventDefault();
                detailHeading.current?.focus();
              }}
              onCloseAutoFocus={returnToList}
            >
              <DialogHeader className="shrink-0 px-5 pt-5 pr-14 text-left">
                <DialogTitle ref={detailHeading} tabIndex={-1} className="font-serif text-xl">
                  {detailTitle}
                </DialogTitle>
                <DialogDescription className="sr-only">
                  Journal entry details and AI reflection.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-4 overflow-y-auto overscroll-contain px-4 pb-4">
                {showMobileDetail && <JournalRemovalWarning inline />}
                {notices}{renderDetailContent()}
              </div>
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
          <DialogContent
            className="max-w-md rounded-2xl"
            onCloseAutoFocus={() => (detailHeading.current ?? searchInput.current)?.focus()}
          >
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
            className="flex max-h-[calc(100dvh-2rem)] w-[calc(100vw-32px)] max-w-2xl flex-col gap-0 scroll-py-2 overflow-y-auto overscroll-contain rounded-2xl p-0 [overflow-wrap:anywhere] sm:max-h-[90dvh]"
            onOpenAutoFocus={event => {
              // Native focus scrolls past the introduction when text is enlarged.
              const field = journalEntryTextareaRef.current;
              if (!field) return;
              event.preventDefault();
              field.focus();
            }}
            onCloseAutoFocus={draft.focusResume}
          >
            <DialogHeader className="shrink-0 pl-[min(1.25rem,20px)] pt-5 pr-10 pb-2 text-left sm:pl-6 sm:pt-6 sm:pr-12">
              <DialogTitle className="font-serif">
                New Journal Entry
              </DialogTitle>
            </DialogHeader>

            {/* Let the dialog scroll too if enlarged text leaves no room for the editor. */}
            <div
              ref={keepDraftFocusVisible}
              className="min-h-24 flex-1 scroll-py-2 overflow-y-auto px-[min(1.25rem,20px)] pt-2 pb-4 sm:px-6"
            >
              <DialogDescription className="mb-4 text-sm leading-relaxed">
                What is on your heart today? Reflect on circumstances,
                emotions, struggles, or thanksgivings. Consider: What happened?
                How did you respond? What might God be teaching you?
              </DialogDescription>
              {submissionError && (
                <div
                  ref={submissionAlert}
                  tabIndex={-1}
                  className="status--warning mb-4 flex items-start gap-3 rounded-lg p-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  role="alert"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <div>
                    <p className="text-sm font-medium">We couldn’t confirm the save.</p>
                    <p className="mt-1 text-xs">{submissionError}</p>
                  </div>
                </div>
              )}
              <Textarea
                ref={journalEntryTextareaRef}
                aria-label="Journal entry"
                aria-describedby="entry-save-info"
                aria-invalid={!!newEntryText && !!wordError}
                placeholder="Write your journal entry..."
                value={newEntryText}
                onInput={handleJournalEntryInput}
                onChange={(e) => draft.update({ entryText: e.target.value })}
                className="mb-4 min-h-[200px] max-h-[42dvh] resize-none overflow-y-hidden"
                disabled={isSubmitting}
              />
              <JournalDraftStatus draft={draft} disabled={isSubmitting} />
              <p className="mt-2 text-xs text-muted-foreground">
                Tip: Reflect on what happened, how you responded, and what God
                might be teaching you
              </p>
              {newEntryText.length === 0 && (
                <details className="mt-4 text-sm">
                  <summary className="cursor-pointer rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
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

            <JournalSaveInfo id="entry-save-info" error={wordError} audience="Your journal entry stays private." />
            <DialogFooter className="shrink-0 flex-row flex-wrap justify-end gap-2 bg-background px-[min(1.25rem,20px)] py-3 sm:px-6 sm:space-x-0">
              <Button
                variant="outline"
                className="flex-auto px-2 sm:flex-none sm:px-4"
                onClick={() => draft.close()}
                disabled={isSubmitting}
              >
                Close
              </Button>
              <Button
                className="h-auto min-h-9 flex-auto whitespace-normal px-2 sm:flex-none sm:px-4"
                onClick={handleSubmitEntry}
                aria-describedby="entry-save-info"
                disabled={!!wordError || isSubmitting}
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
