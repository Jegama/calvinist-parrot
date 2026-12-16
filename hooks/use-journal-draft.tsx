"use client";

import { useId, useMemo, useState, useSyncExternalStore } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { useAuth } from "@/hooks/use-auth";
import {
  journalHeaders, journalPeriods, journalRevisionId, journalScope, onlyInMemory, readJournalDraft, subscribeJournalDraft,
  writeJournalDraft, type JournalScope,
} from "@/lib/journal-draft";
import { currentChatLogout } from "@/lib/question-draft";
import { planRevisionFields } from "@/lib/plan-fields";

const record = z.object({ id: z.string(), updatedAt: z.string() });
type Base = z.infer<typeof record> | null;
type Draft<T> = { draftId: string; base: Base; fields: T; revision?: number; submitted?: string };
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
    revision: z.number().optional(), submitted: z.uuid().optional(),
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
    setEditor({ scope, id: draft.draftId });
    writeJournalDraft(key, JSON.stringify({ ...draft, fields, revision: (draft.revision ?? 0) + 1 }));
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
    if (!editing || !draft) throw new Error("Reopen your draft before saving.");
    const entry = options.kind === "personal" || options.kind === "log";
    const [headers, revisionId] = await Promise.all([
      journalHeaders(options.userId),
      entry || draft.base ? journalRevisionId(draft.draftId, entry ? draft.fields : planRevisionFields(draft.fields)) : draft.draftId,
    ]);
    if (!current() || read() !== snapshot) {
      throw new Error("This draft changed. Reopen it before saving.");
    }
    // A plan edit stays pinned to the original record. Only a retry of
    // the submitted fields can acknowledge its old version without writing.
    let expected = snapshot;
    const retry = !!draft.base && revisionId === draft.submitted;
    // Pre-filled plans can be saved without a single keystroke.
    if (!entry && (!snapshot || (draft.base && !retry))) {
      expected = JSON.stringify(draft.base ? { ...draft, submitted: revisionId } : draft);
      writeJournalDraft(key, expected);
    }
    return {
      headers: retry ? { ...headers, "x-parrot-draft-retry": "1" } : headers,
      draftId: entry ? revisionId : draft.draftId,
      confirm: () => clear(expected),
    };
  }

  return {
    draftId: draft?.draftId, submitted: !!draft?.submitted,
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

function DiscardDraft({ draft, disabled, past }: { draft: Controls; disabled?: boolean; past?: boolean }) {
  return (
    <Dialog open={draft.discarding} onOpenChange={open => open ? draft.askDiscard() : draft.cancelDiscard()}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" className="h-auto min-h-9 max-w-full whitespace-normal" disabled={disabled}>Discard draft</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-1rem)] max-w-md overflow-y-auto rounded-2xl p-[min(1.5rem,24px)]">
        <DialogHeader>
          <DialogTitle className="px-6 sm:pl-0">Discard draft?</DialogTitle>
          <DialogDescription>
            {draft.failed && warning + " "}Discarding permanently removes your unsaved changes.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => {
            draft.cancelDiscard();
            if (!past && draft.available) draft.resume();
          }}>
            {past ? "Keep draft" : "Keep editing"}
          </Button>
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
      <div className="flex max-w-full flex-wrap gap-2">
        <Button id={draft.resumeId} className="h-auto min-h-9 max-w-full whitespace-normal" onClick={draft.resume}>Resume draft</Button>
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

type PeriodDraftProps<T extends object> = JournalScope & {
  kind: "annual" | "monthly";
  period: number | string;
  schema: z.ZodType<T>;
  title: (period: string) => string;
};

function PastDraft<T extends object>(props: PeriodDraftProps<T>) {
  const draft = useJournalDraft(props);
  if (!draft.available || !draft.fields) return null;
  const title = props.title(String(props.period));
  const details = Object.entries(draft.fields).filter(([, value]) => value).map(([field, value]) => {
    const label = field[0].toUpperCase() + field.slice(1).replace(/[A-Z]/g, c => " " + c.toLowerCase());
    return label + "\n" + value;
  }).join("\n\n");
  return (
    <details className="rounded-xl border p-4">
      <summary className="cursor-pointer font-medium">{title}</summary>
      <p className="my-3 text-sm">This period has ended. Select and copy anything you want to keep.</p>
      <textarea readOnly aria-label={title} value={details} rows={6}
        className="mb-3 w-full rounded-md border bg-input-bg p-3 text-sm" onFocus={event => event.target.select()} />
      <DiscardDraft draft={draft} past />
    </details>
  );
}

export function PastJournalDrafts<T extends object>(props: PeriodDraftProps<T>) {
  const { draftGeneration } = useAuth();
  const periods = useSyncExternalStore(subscribeJournalDraft,
    () => journalPeriods(props, draftGeneration).join(","), () => "");
  return periods.split(",").filter(period => period && period < String(props.period)).map(period => (
    <PastDraft key={period} {...props} period={props.kind === "annual" ? Number(period) : period} />
  ));
}
