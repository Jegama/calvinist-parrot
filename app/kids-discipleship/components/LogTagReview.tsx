"use client";

import { useState } from "react";
import { Check, Tags } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { HERITAGE_TAG_OPTIONS, MAX_TAGS_PER_GROUP, TAG_GROUPS, type HeritageTags } from "@/lib/heritage-tags";

const labels = {
  circumstance: "Circumstances",
  heartIssue: "Heart issues",
  virtue: "Virtues",
  developmentalArea: "Developmental areas",
};

interface Props {
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  reviewTab?: React.RefObject<HTMLButtonElement | null>;
  entryText: string;
  category: "NURTURE" | "ADMONITION";
  tags: HeritageTags;
  pending: boolean;
  onSave: (tags: HeritageTags) => Promise<void>;
}

export function LogTagReview({ triggerRef, reviewTab, entryText, category, tags, pending, onSave }: Props) {
  const [draft, setDraft] = useState<HeritageTags | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const groups = TAG_GROUPS.filter(group => group !== "heartIssue" || category === "ADMONITION");

  function openEditor(open: boolean) {
    if (saving) return;
    setError(null);
    if (!open) return setDraft(null);
    const selected: HeritageTags = { circumstance: [], heartIssue: [], virtue: [], developmentalArea: [] };
    for (const group of groups) {
      selected[group] = HERITAGE_TAG_OPTIONS[group].filter(tag => tags[group]?.includes(tag));
    }
    setDraft(selected);
  }

  async function save() {
    if (!draft || saving) return;
    setSaving(true);
    setError(null);
    try {
      await onSave(draft);
      setDraft(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t save your tags. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={!!draft} onOpenChange={openEditor}>
      <DialogTrigger asChild>
        <Button ref={triggerRef} type="button" variant={pending ? "outline" : "ghost"} size="sm" className="h-auto min-h-8 whitespace-normal">
          <Tags aria-hidden="true" />{pending ? "Review tags" : "Edit tags"}
        </Button>
      </DialogTrigger>
      <DialogContent
        className="flex max-h-[90dvh] w-[calc(100vw-2rem)] flex-col overflow-y-auto rounded-2xl p-4 sm:p-6"
        onCloseAutoFocus={event => {
          // A reviewed card leaves the filtered queue. Its tab stays visible with the new count.
          const target = triggerRef.current ?? reviewTab?.current;
          if (!target) return;
          event.preventDefault();
          target.focus();
        }}
      >
        <DialogHeader className="pr-6 text-left">
          <DialogTitle>Review tags for this moment</DialogTitle>
          <DialogDescription>
            Choose up to {MAX_TAGS_PER_GROUP} per group, or leave a group empty. Select only what you observed in your child.
            Saved tags inform the monthly review.
          </DialogDescription>
        </DialogHeader>
        {draft && (
          <div className="min-h-28 space-y-4 overflow-y-auto overscroll-contain p-1">
            <p className="whitespace-pre-wrap rounded-lg bg-muted/50 p-3 text-sm [overflow-wrap:anywhere]">{entryText}</p>
            {groups.map(group => (
              <fieldset key={group} disabled={saving} className="min-w-0">
                <legend className="mb-2 text-sm font-semibold">{labels[group]}</legend>
                <div className="flex flex-wrap gap-2">
                  {HERITAGE_TAG_OPTIONS[group].map(tag => {
                    const selected = draft[group].includes(tag);
                    return (
                      <Button
                        key={tag}
                        type="button"
                        size="sm"
                        variant={selected ? "default" : "outline"}
                        className="h-auto min-h-9 max-w-full whitespace-normal rounded-full"
                        aria-pressed={selected}
                        disabled={!selected && draft[group].length >= MAX_TAGS_PER_GROUP}
                        onClick={() => setDraft({
                          ...draft,
                          [group]: selected ? draft[group].filter(t => t !== tag) : [...draft[group], tag],
                        })}
                      >
                        {selected && <Check aria-hidden="true" />}{tag}
                      </Button>
                    );
                  })}
                </div>
              </fieldset>
            ))}
          </div>
        )}
        {error && <p role="alert" className="text-sm text-warning">{error}</p>}
        <DialogFooter className="gap-2">
          <Button variant="outline" disabled={saving} onClick={() => openEditor(false)}>Cancel</Button>
          <Button onClick={save} disabled={saving || groups.some(group => (draft?.[group].length ?? 0) > MAX_TAGS_PER_GROUP)}>
            {saving ? "Saving…" : "Save tags"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
