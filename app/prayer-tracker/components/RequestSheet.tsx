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
import { RequestFamilyPicker } from "./RequestFamilyPicker";

type RequestSheetProps = {
  name: string;
  isOpen: boolean;
  sheetState: PersonalSheetState;
  families: Family[];
  isLoading: boolean;
  error: string | null;
  answeringRequestId: string | null;
  onToggleStatus: (status: "ACTIVE" | "ANSWERED") => void | Promise<void>;
  onOpenChange: (open: boolean) => void;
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
  isLoading,
  error,
  answeringRequestId,
  onToggleStatus,
  onOpenChange,
  onUpdate,
  onSave,
  onMarkAnswered,
  onDelete,
}: RequestSheetProps) {
  const isAnswered = sheetState.status === "ANSWERED";
  const isMarking = answeringRequestId === sheetState.id;

  return (
    <Sheet open={isOpen} onOpenChange={onOpenChange}>
      <SheetContent className="sm:max-w-lg bg-card overflow-y-auto">
        <SheetHeader>
          <SheetTitle>Edit request</SheetTitle>
          <SheetDescription>Update or celebrate answered prayer.</SheetDescription>
        </SheetHeader>
        <div className="mt-6 space-y-4">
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
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </div>
        <SheetFooter className="mt-6 gap-2">
          <div className="flex flex-1 flex-wrap gap-2">
            {!isAnswered && (
              <Button type="button" variant="secondary" onClick={onMarkAnswered} disabled={isLoading || isMarking}>
                {isMarking ? "Saving..." : "Mark Answered"}
              </Button>
            )}
            <ConfirmAction label="Delete" title="Delete this prayer request?"
              description={`“${name}” will be permanently removed for everyone in your household. This cannot be undone.`}
              confirm="Delete request" disabled={isLoading || !name} onConfirm={onDelete} />
          </div>
          <div className="flex gap-2">
            <SheetClose asChild>
              <Button type="button" variant="outline" disabled={isLoading}>
                Cancel
              </Button>
            </SheetClose>
            <Button onClick={onSave} disabled={isLoading}>
              {isLoading ? "Saving..." : "Save changes"}
            </Button>
          </div>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
