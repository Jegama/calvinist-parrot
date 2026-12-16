"use client";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Separator } from "@/components/ui/separator";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { UnifiedRequest, NewPersonalFormState, Family } from "../types";
import { formatRelative, formatTimeSince } from "../utils";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { RequestStatusChange } from "../hooks/use-request-manager";
import { ChevronFirst, ChevronLast, ChevronLeft, ChevronRight } from "lucide-react";
import { RequestFamilyPicker } from "./RequestFamilyPicker";
import { FromSourceBadge } from "./FromSourceBadge";

const joinClassNames = (base: string, extra?: string) => {
  if (!extra) return base;
  return [base, extra].filter(Boolean).join(" ");
};

type RequestsSectionProps = {
  className?: string;
  requests: UnifiedRequest[];
  families: Family[];
  newRequest: NewPersonalFormState;
  requestFormError: string | null;
  statusChange: RequestStatusChange | null;
  onNewRequestChange: (changes: Partial<NewPersonalFormState>) => void;
  onCreateRequest: () => void;
  onEditRequest: (item: UnifiedRequest, trigger: HTMLButtonElement) => void;
  onStatusChange: (item: UnifiedRequest, kind: RequestStatusChange["kind"]) => void;
};

export function RequestsSection({
  className,
  requests,
  families,
  newRequest,
  requestFormError,
  statusChange,
  onNewRequestChange,
  onCreateRequest,
  onEditRequest,
  onStatusChange,
}: RequestsSectionProps) {
  const PAGE_SIZE = 10;
  const [page, setPage] = useState(1);
  const [requestFilter, setRequestFilter] = useState<string>("active");

  // Track departures from the selected status filter only. A later sync can
  // move the same item back, remove it, or change its destination page.
  const [previous, setPrevious] = useState(requests);
  const [departed, setDeparted] = useState<string[]>([]);
  if (previous !== requests) {
    setPrevious(requests);
    if (requestFilter === "active" || requestFilter === "answered") {
      const shown = (item: UnifiedRequest) => (item.status === "ANSWERED") === (requestFilter === "answered");
      const notify = new Set([...departed, ...previous.filter(shown).map(item => item.id)]);
      setDeparted(requests.filter(item => !shown(item) && notify.has(item.id)).map(item => item.id));
    }
  }

  const filteredRequests = useMemo(() => {
    switch (requestFilter) {
      case "active":
        return requests.filter((item) => item.status !== "ANSWERED");
      case "answered":
        return requests.filter((item) => item.status === "ANSWERED");
      case "household":
        return requests.filter((item) => !item.familyId);
      case "family":
        return requests.filter((item) => Boolean(item.familyId));
      default:
        return requests;
    }
  }, [requestFilter, requests]);

  const total = filteredRequests.length;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const currentPage = total === 0 ? 1 : Math.min(page, totalPages);

  const handleFilterChange = useCallback((value: string) => {
    setDeparted([]);
    setRequestFilter(value);
    setPage(1);
  }, []);

  const pagedRequests = useMemo(() => {
    const start = (currentPage - 1) * PAGE_SIZE;
    return filteredRequests.slice(start, start + PAGE_SIZE);
  }, [currentPage, filteredRequests]);

  const canPrev = currentPage > 1;
  const canNext = currentPage < totalPages;

  const filterDisplayNames: Record<string, string> = {
    all: "All requests",
    active: "Active only",
    answered: "Answered stories",
    household: "Household",
    family: "Family-linked",
  };
  const filterSuffix = requestFilter === "all" ? "" : ` in ${filterDisplayNames[requestFilter]}`;

  const hasAnyRequests = requests.length > 0;

  const busy = statusChange?.pending ?? false;
  const focused = useRef<{ id: string; element: HTMLElement } | null>(null);
  const destination = useRef<string | null>(null);
  const action = useRef<string | null>(null);

  function change(item: UnifiedRequest, kind: RequestStatusChange["kind"]) {
    if (busy) return;
    action.current = item.id;
    onStatusChange(item, kind);
  }

  function viewRequest(item: UnifiedRequest) {
    const answered = item.status === "ANSWERED";
    const index = requests.filter(row => (row.status === "ANSWERED") === answered).indexOf(item);
    handleFilterChange(answered ? "answered" : "active");
    setPage(1 + Math.floor(index / PAGE_SIZE));
    destination.current = item.id;
  }

  useLayoutEffect(() => {
    if (destination.current) {
      document.getElementById(`request-title-${destination.current}`)?.focus();
      destination.current = null;
      return;
    }
    // Move focus only after a local action or when sync removes the focused
    // control. Leave a draft, an open sheet or another card alone.
    const last = focused.current;
    const lost = last && !last.element.isConnected;
    const completed = action.current && !busy ? action.current : null;
    if (completed) action.current = null;
    const id = completed ?? (lost ? last.id : null);
    if (!id || (busy && action.current === id)) return;
    // The editor restores focus to this notice on close if its trigger disappeared.
    if (document.querySelector('[data-request-sheet][data-state="open"]')) return;
    if (document.activeElement === document.body || (last?.id === id && document.activeElement === last.element)) {
      (document.getElementById(`request-notice-${id}`) ?? document.getElementById("request-filter"))?.focus();
    }
  });

  const noticeIds = new Set(departed);
  if (statusChange && (!busy || statusChange.kind === "undo")) noticeIds.add(statusChange.id);
  function notice(item: UnifiedRequest) {
    const answered = item.status === "ANSWERED";
    const own = statusChange?.id === item.id ? statusChange : null;
    const failed = own?.error && own.expectedUpdatedAt === item.dateUpdated ? own.error : null;
    const canUndo = !answered && !!item.reopenId;
    const restored = answered && own?.kind === "undo" && item.reopenId === own.reopenId;
    let message = answered ? "was marked answered." : "was reopened.";
    if (canUndo) message = "is active again.";
    if (restored) message = "is back in Answered stories.";
    if (own && !answered && !canUndo && (own.kind !== "answer" || own.error)) message = "is active. Review the latest changes.";
    if (answered && own?.kind === "reopen" && own.error) message = "is still in Answered stories. Review the latest changes.";
    const description = `request-notice-${item.id}`;
    return (
      <div key={item.id} data-request-id={item.id} className="space-y-2 rounded-lg border border-border bg-muted/30 p-3 text-sm [overflow-wrap:anywhere]">
        <p id={description} tabIndex={-1} className="scroll-mt-24 font-medium">
          {failed ? `${item.requestText} — ${failed}` : `${item.requestText} ${message}`}
        </p>
        <div className="flex flex-wrap gap-2">
          {canUndo && (
            <Button variant="outline" className="min-h-11" aria-describedby={description}
              disabled={busy} onClick={() => change(item, "undo")}>
              Undo
            </Button>
          )}
          <Button variant="outline" className="min-h-11" aria-describedby={description} onClick={() => viewRequest(item)}>
            {answered ? "View answered stories" : "View active requests"}
          </Button>
        </div>
      </div>
    );
  }

  const paginationControls = (
    <div className="flex flex-wrap items-center justify-between gap-1 rounded-lg border border-border/60 bg-muted/20 px-2 py-2 text-xs text-muted-foreground">
      <span>
        {Math.min((currentPage - 1) * PAGE_SIZE + 1, total)}-{Math.min(currentPage * PAGE_SIZE, total)} of {total}
        {filterSuffix}
      </span>
      <div className="flex items-center gap-1 [&>button]:size-11 [&>button]:p-0">
        <Button
          size="sm"
          variant="outline"
          onClick={() => setPage(1)}
          disabled={!canPrev}
          aria-label="Go to first page"
        >
          <ChevronFirst className="h-4 w-4" aria-hidden="true" />
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => setPage(Math.max(1, currentPage - 1))}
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
          onClick={() => setPage(Math.min(totalPages, currentPage + 1))}
          disabled={!canNext}
          aria-label="Go to next page"
        >
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => setPage(totalPages)}
          disabled={!canNext}
          aria-label="Go to last page"
        >
          <ChevronLast className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );

  return (
    <Card className={joinClassNames("", className)}>
      <CardHeader className="space-y-2">
        <CardTitle className="text-2xl font-serif">Requests</CardTitle>
        <CardDescription>
          Track petitions for your household and connected families, then record God’s answers with confidence.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6" onFocusCapture={event => {
        const element = event.target;
        const id = element.closest<HTMLElement>("[data-request-id]")?.dataset.requestId;
        focused.current = id ? { element, id } : null;
      }}>
        <div className="space-y-4 rounded-2xl border border-primary/10 bg-muted/30 p-4">
          <div className="space-y-1">
            <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">New Request</p>
            <p className="text-sm text-muted-foreground">
              Keep titles short and add optional notes for additional context.
            </p>
          </div>
          <Input
            placeholder="Request"
            value={newRequest.text}
            onChange={(event) => onNewRequestChange({ text: event.target.value })}
          />
          <Textarea
            placeholder="Notes (optional)"
            value={newRequest.notes}
            onChange={(event) => onNewRequestChange({ notes: event.target.value })}
          />
          <RequestFamilyPicker
            families={families}
            value={newRequest.linkedToFamily}
            onValueChange={(linkedToFamily) => onNewRequestChange({ linkedToFamily })}
          />
          {requestFormError && <p className="text-xs text-destructive">{requestFormError}</p>}
          <Button onClick={onCreateRequest} className="w-full">
            Add Request
          </Button>
        </div>

        <Separator />

        <div className="space-y-4">
          <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
            <div className="space-y-1">
              <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-muted-foreground">Overview</p>
              <h3 className="text-base font-serif text-foreground">Current requests</h3>
              <p className="text-sm text-muted-foreground">
                Use filters to focus on answered stories or the petitions you still carry.
              </p>
            </div>
            <Select value={requestFilter} onValueChange={handleFilterChange}>
              <SelectTrigger id="request-filter" aria-label="Filter requests" className="min-h-11 w-full md:w-[220px]">
                <SelectValue placeholder="Filter requests" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All requests</SelectItem>
                <SelectItem value="active">Active only</SelectItem>
                <SelectItem value="answered">Answered stories</SelectItem>
                <SelectItem value="household">Household only</SelectItem>
                <SelectItem value="family">Family-linked</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <div role="status" aria-atomic="false" className="space-y-2 empty:mb-0">
          {requests.filter(item => noticeIds.has(item.id)).map(notice)}
          {statusChange?.error && !requests.some(item => item.id === statusChange.id) && (
            <p id={`request-notice-${statusChange.id}`} tabIndex={-1}>That request is no longer here.</p>
          )}
        </div>

        {!hasAnyRequests ? (
          <p className="text-sm text-muted-foreground">Start by adding your first prayer request.</p>
        ) : total === 0 ? (
          <p className="text-sm text-muted-foreground">No requests match this filter yet.</p>
        ) : (
          <div className="space-y-4">
            {paginationControls}

            <div className="grid gap-4 md:grid-cols-2">
              {pagedRequests.map((item) => {
                const isHouseholdRequest = !item.familyId;
                const isSaving = busy && statusChange?.id === item.id;
                const titleId = `request-title-${item.id}`;
                const isAnswered = item.status === "ANSWERED";

                return (
                  <div
                    key={item.id}
                    data-request-id={item.id}
                    className={joinClassNames(
                      "min-w-0 rounded-xl border border-border/60 bg-card px-4 py-3 shadow-xs transition-colors hover:border-primary/40 [overflow-wrap:anywhere]",
                      isAnswered ? "ring-1 ring-primary/40" : ""
                    )}
                  >
                    <div className="flex flex-col gap-3">
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <p id={titleId} tabIndex={-1} className="scroll-mt-24 text-sm font-serif font-semibold">{item.requestText}</p>
                          <span className="inline-flex items-center rounded-full border border-border/70 bg-background/80 px-2 py-0.5 text-[11px] font-medium">
                            {isHouseholdRequest ? "Our Family" : item.familyName}
                          </span>
                          <FromSourceBadge
                            linkedJournalEntryId={item.linkedJournalEntryId}
                            linkedEntryType={item.linkedEntryType}
                          />
                          {isAnswered && (
                            <span className="inline-flex items-center rounded-full border border-success/40 bg-success/10 px-2 py-0.5 text-[11px] font-semibold text-foreground">
                              Answered{item.answeredAt && ` ${formatRelative(item.answeredAt)}`}
                            </span>
                          )}
                        </div>
                        {item.notes && <p className="text-xs text-muted-foreground">{item.notes}</p>}
                        <p className="text-xs text-muted-foreground">
                          Last prayed: {formatTimeSince(item.lastPrayedAt)} - Added {formatRelative(item.dateAdded)}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2 [&>button]:min-h-11">
                        <Button size="sm" variant="outline" data-request-id={item.id} aria-describedby={titleId}
                          onClick={event => onEditRequest(item, event.currentTarget)}>
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          aria-describedby={titleId}
                          onClick={() => change(item, isAnswered ? "reopen" : "answer")}
                          disabled={busy}
                        >
                          {isSaving ? "Saving..." : isAnswered ? "Reopen request" : "Mark Answered"}
                        </Button>
                        {!isAnswered && item.reopenId && !noticeIds.has(item.id) && (
                          <Button variant="outline" size="sm" aria-describedby={titleId}
                            disabled={busy} onClick={() => change(item, "undo")}>
                            Undo reopen
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {paginationControls}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
