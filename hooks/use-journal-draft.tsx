"use client";

import { useId, useMemo, useState, useSyncExternalStore } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { useAuth } from "@/hooks/use-auth";
import {
  journalHeaders, journalScope, onlyInMemory, readJournalDraft, subscribeJournalDraft,
  writeJournalDraft, type JournalScope,
} from "@/lib/journal-draft";
import { currentChatLogout } from "@/lib/question-draft";

const record = z.object({ id: z.string(), updatedAt: z.string() });
type Base = z.infer<typeof record> | null;
type Draft<T> = { draftId: string; base: Base; fields: T; requestId?: string; submitted?: boolean };
const warning = "We couldn’t save this draft. Keep this page open.";

function parse<T>(raw: string | null, schema: z.ZodType<Draft<T>>): Draft<T> | null {
  if (!raw) return null;
  try {
    return schema.parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function useJournalDraft<T extends object>(options: JournalScope & { schema: z.ZodType<T> }) {
  const { draftGeneration = null } = useAuth();
  const scope = journalScope(options, draftGeneration);
  const schema = useMemo(() => z.object({
    draftId: z.uuid(), base: record.nullable(), fields: options.schema,
    requestId: z.uuid().optional(), submitted: z.boolean().optional(),
  }), [options.schema]);
  const read = () => readJournalDraft(scope, (value, key) => {
    const saved = parse(value, schema);
    return !!saved && key === scope + (saved.base?.id ?? saved.draftId);
  });
  const snapshot = useSyncExternalStore(subscribeJournalDraft, read, () => null);
  const pending = parse(snapshot, schema);
  const [editor, setEditor] = useState<{ scope: string; id: string; initial?: Draft<T> } | null>(null);
  const resumeId = useId();
  const focusResume = () => document.getElementById(resumeId)?.focus();
  const [discarding, setDiscarding] = useState<string | null>(null);
  const active = editor?.scope === scope ? editor : null;
  const draft = pending ?? active?.initial;
  const editing = !!active && !!draft && draft.draftId === active.id;
  const key = scope + (draft?.base?.id ?? draft?.draftId);
  const failed = !!pending && onlyInMemory(key);
  const current = () => currentChatLogout() === draftGeneration && !!options.userId;

  function start(fields: T, base: Base = null) {
    if (!current() || pending || editing) return;
    const draftId = crypto.randomUUID();
    setEditor({ scope, id: draftId, initial: { draftId, base, fields } });
  }

  function update(fields: T) {
    if (!current() || !draft || !editing) return;
    // Retrying the original text reuses its ID. Editing after a lost
    // receipt must not overwrite or impersonate the earlier submission.
    const requestId = draft.submitted ? crypto.randomUUID() : draft.requestId;
    setEditor({ scope, id: draft.draftId });
    writeJournalDraft(key, JSON.stringify({ draftId: draft.draftId, base: draft.base, fields, requestId }));
  }

  // A save can finish after switching away and resuming the same draft.
  // Only clear the exact draft and fields that were submitted.
  function clear(expected = snapshot) {
    if (current() && read() === expected) {
      writeJournalDraft(key, null);
      setEditor(previous => previous?.scope === scope && previous.id === draft?.draftId ? null : previous);
    }
  }

  async function prepare() {
    const headers = await journalHeaders(options.userId);
    if (!current() || !editing || !draft || read() !== snapshot) {
      throw new Error("This draft changed. Reopen it before saving.");
    }
    let submitted = snapshot;
    if (options.kind === "personal" || options.kind === "log") {
      submitted = JSON.stringify({ ...draft, submitted: true });
      writeJournalDraft(key, submitted);
    }
    return { headers, draftId: draft.requestId ?? draft.draftId, confirm: () => clear(submitted) };
  }

  return {
    editing, available: !!pending && !editing, fields: draft?.fields, base: draft?.base ?? null,
    start, update, prepare, failed, dirty: !!pending,
    resume: () => pending && setEditor({ scope, id: pending.draftId }),
    resumeId, focusResume,
    close: () => {
      if (failed) return setDiscarding(key);
      if (options.period) requestAnimationFrame(focusResume);
      setEditor(null);
    },
    discarding: discarding === key,
    askDiscard: () => setDiscarding(key),
    cancelDiscard: () => setDiscarding(null),
    discard: () => { clear(); setDiscarding(null); },
  };
}

type Controls = Omit<ReturnType<typeof useJournalDraft>, "start" | "update">;

function DiscardDraft({ draft, disabled }: { draft: Controls; disabled?: boolean }) {
  return (
    <Dialog open={draft.discarding} onOpenChange={open => open ? draft.askDiscard() : draft.cancelDiscard()}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" disabled={disabled}>Discard draft</Button>
      </DialogTrigger>
      <DialogContent className="max-w-md rounded-2xl">
        <DialogHeader>
          <DialogTitle>Discard draft?</DialogTitle>
          <DialogDescription>
            {draft.failed && warning + " "}Discarding permanently removes your unsaved changes.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => { draft.cancelDiscard(); if (draft.available) draft.resume(); }}>Keep editing</Button>
          <Button variant="destructive" onClick={draft.discard}>Discard draft</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function JournalDraftPrompt({ draft, title }: { draft: Controls; title: string }) {
  if (!draft.available) return null;
  return (
    <section className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border bg-card p-4">
      <h3 className="grow font-medium" role="status">{title}</h3>
      <div className="flex flex-wrap gap-2">
        <Button id={draft.resumeId} onClick={draft.resume}>Resume draft</Button>
        <DiscardDraft draft={draft} />
      </div>
    </section>
  );
}

export function JournalDraftStatus({ draft, disabled }: { draft: Controls; disabled?: boolean }) {
  if (!draft.dirty || !draft.editing) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      {draft.failed
        ? <p role="alert" className="status-text--warning text-sm">{warning}</p>
        : <p role="status" className="text-sm text-muted-foreground">Draft saved on this device</p>}
      <DiscardDraft draft={draft} disabled={disabled} />
    </div>
  );
}
