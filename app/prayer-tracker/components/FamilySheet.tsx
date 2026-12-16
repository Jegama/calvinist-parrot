"use client";

import { ConfirmAction } from "./ConfirmAction";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { FamilySheetState } from "../types";
import { categoryOption, formatRelative, resolveCategoryTag, withSelectedCategory } from "../utils";

type FamilySheetProps = {
  version?: string;
  name: string;
  requestCount: number;
  isOpen: boolean;
  categories: string[];
  sheetState: FamilySheetState;
  isLoading: boolean;
  error: string | null;
  onOpenChange: (open: boolean) => void;
  onUpdate: (changes: Partial<FamilySheetState>) => void;
  onSave: () => void;
  onArchive: () => void;
  onRestore: (category: string | null) => void;
  onDelete: () => void;
};

export function FamilySheet({
  version, name,
  requestCount,
  isOpen,
  categories,
  sheetState,
  isLoading,
  error,
  onOpenChange,
  onUpdate,
  onSave,
  onArchive,
  onRestore,
  onDelete,
}: FamilySheetProps) {
  const handleCategoryChange = (value: string) => {
    onUpdate({
      categorySelect: value,
      customCategory: value === "__custom" ? sheetState.customCategory : "",
    });
  };

  const showRestore = sheetState.archived;
  const previous = resolveCategoryTag(sheetState.categorySelect, "");
  const selected = sheetState.restoreCategory;
  const available = selected === undefined && categories.includes(previous);
  const target = available ? previous
    : selected === null || (selected && categories.includes(selected)) ? selected : undefined;

  return (
    <Sheet open={isOpen} onOpenChange={onOpenChange}>
      <SheetContent className="sm:max-w-lg bg-card overflow-y-auto">
        <SheetHeader>
          <SheetTitle>Edit family</SheetTitle>
          <SheetDescription>
            {showRestore
              ? "This family is archived. Update details or restore it back to active cards."
              : "Update details or archive this family card."}
          </SheetDescription>
        </SheetHeader>
        <div className="mt-6 space-y-4">
          <Input
            aria-label="Family name" placeholder="Family name"
            value={sheetState.familyName}
            onChange={(event) => onUpdate({ familyName: event.target.value })}
          />
          <Input
            aria-label="Parents" placeholder="Parents"
            value={sheetState.parents}
            onChange={(event) => onUpdate({ parents: event.target.value })}
          />
          <Input
            aria-label="Children (comma-separated)" placeholder="Children (comma-separated)"
            value={sheetState.children}
            onChange={(event) => onUpdate({ children: event.target.value })}
          />
          {!showRestore && <div className="space-y-2">
            <Select value={sheetState.categorySelect} onValueChange={handleCategoryChange}>
              <SelectTrigger aria-label="Family category">
                <SelectValue placeholder="Select category" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No category</SelectItem>
                {withSelectedCategory(categories, previous).map((category) => (
                  <SelectItem key={category} value={categoryOption(category)}>
                    {category}
                  </SelectItem>
                ))}
                <SelectItem value="__custom">Add new category...</SelectItem>
              </SelectContent>
            </Select>
            {sheetState.categorySelect === "__custom" && (
              <Input
                aria-label="New category name" placeholder="New category name"
                value={sheetState.customCategory}
                onChange={(event) => onUpdate({ customCategory: event.target.value })}
              />
            )}
          </div>}
          <div className="following-child:mt-2">
            <label className="text-xs font-medium text-muted-foreground" htmlFor="family-last-prayed">
              Last prayed on
            </label>
            <div className="flex gap-2">
              <Input
                id="family-last-prayed"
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
          {sheetState.archivedAt && (
            <p className="text-xs text-muted-foreground">Archived on {formatRelative(sheetState.archivedAt)}</p>
          )}
          {showRestore && (
            <section className="space-y-3 rounded-xl border p-4 [overflow-wrap:anywhere]">
              <h3 className="font-semibold">
                {available ? `Restore ${name} to ${previous}?` : `Choose a category for ${name}`}
              </h3>
              {!available && (
                <Select
                  value={target === undefined ? "" : target === null ? "none" : categoryOption(target)}
                  onValueChange={value => onUpdate({ restoreCategory: resolveCategoryTag(value, "") || null })}
                >
                  <SelectTrigger aria-label="Restore category" className="h-11">
                    <SelectValue placeholder="Select category" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No category</SelectItem>
                    {categories.map(category => (
                      <SelectItem key={category} value={categoryOption(category)}>{category}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <Button type="button" className="min-h-11" disabled={isLoading || !name || target === undefined}
                onClick={() => target !== undefined && onRestore(target)}>
                Restore family
              </Button>
            </section>
          )}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </div>
        <SheetFooter className="mt-6 gap-2">
          <div className="flex flex-1 flex-wrap gap-2">
            {!showRestore && (
              <Button type="button" variant="secondary" onClick={onArchive} disabled={isLoading}>
                Archive
              </Button>
            )}
            <ConfirmAction key={version} label="Delete" title={`Delete ${name} permanently?`}
              description={`This removes the family and ${requestCount} linked prayer ${requestCount === 1 ? "request" : "requests"} for everyone in your household. This cannot be undone. ${showRestore ? "Keep it archived to preserve its history." : "Choose Archive instead to keep its history."}`}
              confirm="Delete family" disabled={isLoading || !name || !version} onConfirm={onDelete} />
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
