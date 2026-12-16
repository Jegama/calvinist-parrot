"use client";

import { useLayoutEffect, useRef } from "react";
import { ConfirmAction } from "./ConfirmAction";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { PersonalSheetState, Family, UnifiedRequest } from "../types";
import { isFamilyArchived } from "../utils";
import { RequestFamilyPicker } from "./RequestFamilyPicker";

type RequestSheetProps = {
  savedRequest?: UnifiedRequest;
  isOpen: boolean;
  sheetState: PersonalSheetState;
  families: Family[];
  pendingAction: "saving" | "deleting" | null;
  error: string | null;
  answeringRequestId: string | null;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus: (event: Event) => void;
  onUpdate: (changes: Partial<PersonalSheetState>) => void;
  onSave: () => void;
  onMarkAnswered: (item: UnifiedRequest) => void;
  onDelete: () => void;
};

export function RequestSheet({
  savedRequest,
  isOpen,
  sheetState,
  families,
  pendingAction,
  error,
  answeringRequestId,
  onOpenChange,
  onCloseAutoFocus,
  onUpdate,
  onSave,
  onMarkAnswered,
  onDelete,
}: RequestSheetProps) {
  const creating = !sheetState.id;
  const household = sheetState.linkedToFamily === "household";
  const family = families.find(item => item.id === sheetState.linkedToFamily);
  const unavailable = creating && !household && (!family || isFamilyArchived(family));
  const destination = household ? "Our Family" : family?.familyName;
  const missing = !creating && !savedRequest;
  const isAnswered = savedRequest?.status === "ANSWERED";
  const canAnswer = savedRequest && !isAnswered;
  const review = canAnswer && savedRequest.dateUpdated !== sheetState.originalUpdatedAt;
  const isMarking = answeringRequestId === sheetState.id;
  const isLoading = pendingAction !== null || isMarking;
  const focused = useRef<HTMLElement | null>(null);
  const summary = useRef<HTMLElement>(null);
  const status = useRef<HTMLParagraphElement>(null);

  useLayoutEffect(() => {
    // A sync can replace a focused action or leave Save disabled on removal.
    const last = focused.current;
    if (!isOpen || !last || (document.activeElement !== document.body && document.activeElement !== last)) return;
    if (!last.isConnected || (missing && last.matches(":disabled"))) {
      (summary.current ?? status.current)?.focus();
    }
  }, [isOpen, missing, savedRequest]);

  const answer = canAnswer && (
    <Button type="button" className="h-auto min-h-11 whitespace-normal aria-disabled:cursor-wait" variant="secondary"
      disabled={pendingAction !== null} aria-disabled={answeringRequestId !== null}
      onClick={() => {
        if (answeringRequestId === null) onMarkAnswered(savedRequest);
      }}>
      {isMarking ? "Saving..." : review ? "Mark latest as answered" : "Mark Answered"}
    </Button>
  );

  return (
    <Sheet open={isOpen} onOpenChange={onOpenChange}>
      <SheetContent
        data-request-sheet
        onFocusCapture={event => { focused.current = event.target; }}
        onCloseAutoFocus={onCloseAutoFocus}
        className="w-full overflow-y-auto overscroll-contain bg-card [overflow-wrap:anywhere] sm:max-w-lg [&>button]:right-2 [&>button]:top-2 [&>button]:grid [&>button]:size-11 [&>button]:place-items-center"
      >
        <SheetHeader className="pr-8 text-left">
          <SheetTitle>
            {creating ? (destination ? `New request for ${destination}` : "New request") : "Edit request"}
          </SheetTitle>
          <SheetDescription>
            {creating ? "Add a prayer request and optional notes. You can change the family below." : "Update or celebrate answered prayer."}
          </SheetDescription>
        </SheetHeader>
        <fieldset disabled={isLoading} className="mt-6 min-w-0 space-y-4 [&>button]:min-h-11 [&>input]:min-h-11">
          <Input
            aria-label="Request" placeholder="Request"
            value={sheetState.requestText}
            onChange={(event) => onUpdate({ requestText: event.target.value })}
          />
          <Textarea
            aria-label="Notes" placeholder="Notes"
            value={sheetState.notes}
            onChange={(event) => onUpdate({ notes: event.target.value })}
          />
          <RequestFamilyPicker
            families={families}
            value={sheetState.linkedToFamily}
            onValueChange={(linkedToFamily) => onUpdate({ linkedToFamily })}
          />
          {!creating && (
            <>
              <div className="following-child:mt-2">
                <label className="text-xs font-medium text-muted-foreground" htmlFor="request-last-prayed">
                  Last prayed on
                </label>
                <div className="flex gap-2">
                  <Input
                    id="request-last-prayed"
                    type="date"
                    value={sheetState.lastPrayedAt}
                    onChange={(event) => onUpdate({ lastPrayedAt: event.target.value })}
                    max="9999-12-31"
                  />
                  {sheetState.lastPrayedAt && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => onUpdate({ lastPrayedAt: "" })}
                      disabled={isLoading}
                    >
                      Clear
                    </Button>
                  )}
                </div>
              </div>
              {missing ? (
                <p ref={status} tabIndex={-1} role="alert" className="border-l-2 border-destructive pl-2 text-sm font-medium">
                  This request moved or was removed. Copy your edits before closing.
                </p>
              ) : (
                <>
                  <p ref={status} tabIndex={-1} role="status" className="text-sm">
                    Status: {isAnswered ? "Answered" : "Active"}{review && ". Review the latest request before marking it answered."}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {canAnswer && "Mark Answered saves immediately. "}Cancel only discards your edits.
                  </p>
                </>
              )}
            </>
          )}
          {(unavailable || (error && !missing)) && (
            <p role="alert" className="border-l-2 border-destructive pl-2 text-sm font-medium text-card-foreground">
              {unavailable ? "This family is no longer available. Choose another family." : error}
            </p>
          )}
        </fieldset>
        {review && (
          // A newer revision closes the review so confirmation always applies to the details shown.
          <details key={savedRequest.dateUpdated} className="mt-4 rounded-lg border bg-muted/30 px-3 text-sm">
            <summary ref={summary} className="min-h-11 cursor-pointer py-3 font-medium">Review latest request</summary>
            <div className="space-y-2 pb-3">
              <p className="font-medium">{savedRequest.requestText}</p>
              <p className="whitespace-pre-wrap">{savedRequest.notes || "No notes"}</p>
              <p>{savedRequest.familyName || "Our Family"} · Last prayed: {savedRequest.lastPrayedAt
                ? new Date(savedRequest.lastPrayedAt).toLocaleString() : "Never"}</p>
              <p>Marking this saved request answered leaves your draft above unchanged.</p>
              {answer}
            </div>
          </details>
        )}
        <SheetFooter className="mt-6 gap-2 [&_button]:min-h-11">
          {savedRequest && (
            <div className="flex flex-1 flex-wrap gap-2">
              {!review && answer}
              <ConfirmAction label={pendingAction === "deleting" ? "Deleting…" : "Delete"} title="Delete this prayer request?"
                description={`“${savedRequest.requestText}” will be permanently removed for everyone in your household. This cannot be undone.`}
                confirm="Delete request" disabled={isLoading} onConfirm={onDelete} />
            </div>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <SheetClose asChild>
              <Button type="button" variant="outline" disabled={pendingAction === "saving"}>
                Cancel
              </Button>
            </SheetClose>
            <Button onClick={onSave} disabled={isLoading || unavailable || missing}>
              {pendingAction === "saving" ? "Saving..." : creating ? "Add Request" : "Save changes"}
            </Button>
          </div>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
