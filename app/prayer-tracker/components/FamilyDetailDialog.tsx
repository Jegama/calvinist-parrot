"use client";

import { useRef } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { Family, UnifiedRequest } from "../types";
import type { RequestStatusChange } from "../hooks/use-request-manager";
import { formatRelative, formatTimeSince, isFamilyArchived } from "../utils";
import { FromSourceBadge } from "./FromSourceBadge";

type FamilyDetailDialogProps = {
  isOpen: boolean;
  family: Family | null;
  requests: UnifiedRequest[];
  statusChange: RequestStatusChange | null;
  onOpenChange: (open: boolean) => void;
  onAddRequest: (familyId: string, trigger: HTMLButtonElement) => void;
  onEditRequest: (request: UnifiedRequest, trigger: HTMLButtonElement) => void;
  onMarkAnswered: (request: UnifiedRequest) => void;
};

export function FamilyDetailDialog({
  isOpen,
  family,
  requests,
  statusChange,
  onOpenChange,
  onAddRequest,
  onEditRequest,
  onMarkAnswered,
}: FamilyDetailDialogProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  if (!family) return null;

  const familyRequests = requests.filter(request => request.familyId === family.id);
  const active = familyRequests.filter(request => request.status !== "ANSWERED");
  const answered = familyRequests.filter(request => request.status === "ANSWERED");

  function requestCard(request: UnifiedRequest) {
    const change = statusChange?.id === request.id ? statusChange : null;
    const error = request.status !== "ANSWERED" && change?.kind === "answer" ? change.error : null;
    const titleId = `family-detail-request-${request.id}`;
    return (
      <Card key={request.id}>
        <CardContent className="space-y-2 p-4 sm:px-6">
          <p id={titleId} tabIndex={-1} className="font-serif text-sm font-semibold">{request.requestText}</p>
          {request.notes && <p className="text-sm text-muted-foreground">{request.notes}</p>}
          <FromSourceBadge
            linkedJournalEntryId={request.linkedJournalEntryId}
            linkedEntryType={request.linkedEntryType}
          />
          <p className="text-xs text-muted-foreground">
            Last prayed {formatTimeSince(request.lastPrayedAt)} · Added {formatRelative(request.dateAdded)}
          </p>
          {request.status === "ANSWERED" && request.answeredAt && (
            <p className="text-xs font-medium">Answered {formatRelative(request.answeredAt)}</p>
          )}
          {error && <p role="alert" className="border-l-2 border-destructive pl-2 text-sm font-medium text-card-foreground">{error}</p>}
          <div className="flex flex-wrap gap-2 pt-1">
            <Button variant="outline" className="min-h-11" aria-describedby={titleId} onClick={event => onEditRequest(request, event.currentTarget)}>
              Edit
            </Button>
            {request.status !== "ANSWERED" && (
              <Button
                variant="secondary"
                className="h-auto min-h-11 whitespace-normal aria-disabled:cursor-wait"
                aria-describedby={titleId}
                aria-disabled={statusChange?.pending}
                onClick={() => {
                  if (!statusChange?.pending) onMarkAnswered(request);
                }}
              >
                {change?.pending ? "Saving..." : "Mark Answered"}
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex max-h-[min(90dvh,calc(100dvh-2*max(1rem,env(safe-area-inset-top),env(safe-area-inset-bottom))))] w-[calc(100%-2*max(0.75rem,env(safe-area-inset-left),env(safe-area-inset-right)))] flex-col gap-0 overflow-hidden rounded-2xl p-0 [overflow-wrap:anywhere] sm:max-w-2xl sm:rounded-2xl [&>button]:right-2 [&>button]:top-2 [&>button]:grid [&>button]:size-11 [&>button]:place-items-center"
        closeLabel="Close family details"
        aria-describedby={undefined}
        onOpenAutoFocus={event => {
          event.preventDefault();
          heading.current?.focus();
        }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          if (document.querySelector('[data-request-sheet][data-state="open"]')) return;
          (document.getElementById(`family-title-${family.id}`) ?? document.getElementById("family-directory-search"))?.focus();
        }}
      >
        <DialogHeader className="shrink-0 border-b bg-card px-4 py-4 pr-14 text-left sm:pl-6">
          <DialogTitle ref={heading} data-family-heading tabIndex={-1} className="max-h-[30dvh] overflow-y-auto font-serif text-xl leading-snug">
            {family.familyName}
          </DialogTitle>
        </DialogHeader>

        <div
          tabIndex={0}
          role="region"
          aria-label="Family members and prayer requests"
          className="space-y-5 overflow-y-auto overscroll-contain p-4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:p-6"
        >
          <div className="space-y-2">
            {family.categoryTag && (
              <span className="inline-block rounded-full border bg-card px-2 py-0.5 text-xs font-medium">
                {family.categoryTag}
              </span>
            )}
            <p className="text-sm text-muted-foreground">
              Last prayed for: {formatRelative(family.lastPrayedAt)}
              {family.lastPrayedAt && ` (${formatTimeSince(family.lastPrayedAt)})`}
              {family.lastPrayedBy?.displayName && ` by ${family.lastPrayedBy.displayName}`}
            </p>
          </div>
          {(family.parents || family.children?.length > 0) && (
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              {family.parents && (
                <div>
                  <dt className="font-semibold">Parents</dt>
                  <dd>{family.parents}</dd>
                </div>
              )}
              {family.children?.length > 0 && (
                <div>
                  <dt className="font-semibold">Children</dt>
                  <dd>{family.children.join(", ")}</dd>
                </div>
              )}
            </dl>
          )}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-lg font-semibold">Active requests</h3>
              {!isFamilyArchived(family) && (
                <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal"
                  aria-label={`Add a request for ${family.familyName}`} aria-haspopup="dialog"
                  onClick={event => onAddRequest(family.id, event.currentTarget)}>
                  Add a request
                </Button>
              )}
            </div>
            {active.length ? active.map(requestCard) : (
              <p className="text-sm text-muted-foreground">
                No active requests for {family.familyName}.
              </p>
            )}
          </section>
          {answered.length > 0 && (
            <section className="space-y-3">
              <h3 className="text-lg font-semibold">Answered requests</h3>
              {answered.map(requestCard)}
            </section>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
