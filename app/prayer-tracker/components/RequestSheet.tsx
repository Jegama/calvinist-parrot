"use client";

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
import { PersonalSheetState, Family } from "../types";
import { isFamilyArchived } from "../utils";
import { RequestFamilyPicker } from "./RequestFamilyPicker";

type RequestSheetProps = {
  name: string;
  isOpen: boolean;
  sheetState: PersonalSheetState;
  families: Family[];
  pendingAction: "saving" | "deleting" | null;
  error: string | null;
  answeringRequestId: string | null;
  onToggleStatus: (status: "ACTIVE" | "ANSWERED") => void | Promise<void>;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus: (event: Event) => void;
  onUpdate: (changes: Partial<PersonalSheetState>) => void;
  onSave: () => void;
  onMarkAnswered: () => void;
  onDelete: () => void;
};

export function RequestSheet({
  name,
  isOpen,
  sheetState,
  families,
  pendingAction,
  error,
  answeringRequestId,
  onToggleStatus,
  onOpenChange,
  onCloseAutoFocus,
  onUpdate,
  onSave,
  onMarkAnswered,
  onDelete,
}: RequestSheetProps) {
  const isLoading = pendingAction !== null;
  const creating = !sheetState.id;
  const household = sheetState.linkedToFamily === "household";
  const family = families.find(item => item.id === sheetState.linkedToFamily);
  const unavailable = creating && !household && (!family || isFamilyArchived(family));
  const destination = household ? "Our Family" : family?.familyName;
  const isAnswered = sheetState.status === "ANSWERED";
  const isMarking = answeringRequestId === sheetState.id;

  return (
    <Sheet open={isOpen} onOpenChange={onOpenChange}>
      <SheetContent
        data-request-sheet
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
              <div className="flex flex-col gap-2 rounded-lg border border-border/60 bg-muted/20 px-3 py-2 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
                <span>Status: {isAnswered ? "Answered" : "Active"}</span>
                {isAnswered && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => onToggleStatus("ACTIVE")}
                    disabled={isLoading || isMarking}
                  >
                    Reopen request
                  </Button>
                )}
              </div>
            </>
          )}
          {unavailable && <p role="alert" className="text-sm text-destructive">This family is no longer available. Choose another family.</p>}
          {error && !unavailable && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </fieldset>
        <SheetFooter className="mt-6 gap-2 [&_button]:min-h-11">
          {!creating && (
            <div className="flex flex-1 flex-wrap gap-2">
              {!isAnswered && (
                <Button type="button" variant="secondary" onClick={onMarkAnswered} disabled={isLoading || isMarking}>
                  {isMarking ? "Saving..." : "Mark Answered"}
                </Button>
              )}
              <ConfirmAction label={pendingAction === "deleting" ? "Deleting…" : "Delete"} title="Delete this prayer request?"
                description={`“${name}” will be permanently removed for everyone in your household. This cannot be undone.`}
                confirm="Delete request" disabled={isLoading || !name} onConfirm={onDelete} />
            </div>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <SheetClose asChild>
              <Button type="button" variant="outline" disabled={pendingAction === "saving"}>
                Cancel
              </Button>
            </SheetClose>
            <Button onClick={onSave} disabled={isLoading || unavailable}>
              {pendingAction === "saving" ? "Saving..." : creating ? "Add Request" : "Save changes"}
            </Button>
          </div>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
