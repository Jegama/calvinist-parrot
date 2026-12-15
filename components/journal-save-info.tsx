import { journalWordRange } from "@/lib/journal-words";

export function JournalSaveInfo({ id, error, audience }: { id: string; error: string | null; audience: string }) {
  return (
    <div id={id} className="shrink-0 border-t px-5 pt-3 text-sm sm:px-6">
      <p className="flex flex-wrap gap-x-3">
        <span>{journalWordRange}</span>
        <span role="status" className="font-medium">{error}</span>
      </p>
      <p className="text-muted-foreground">{audience}</p>
    </div>
  );
}
