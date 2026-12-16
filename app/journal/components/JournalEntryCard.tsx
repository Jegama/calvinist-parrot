// app/journal/components/JournalEntryCard.tsx
// Card component for displaying a journal entry in the list

import { Card, CardContent, CardTitleButton } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { BookOpen, Sparkles, RefreshCw } from "lucide-react";
import type {
  Call1Output,
  Call2Output,
  JournalGenerationStatus,
} from "@/types/journal";

interface JournalEntry {
  id: string;
  entryDate: string;
  entryText: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  aiOutput: {
    call1: Call1Output | null;
    call2: Call2Output | null;
  } | null;
  generationStatus: JournalGenerationStatus;
  statusUnknown?: boolean;
}

interface JournalEntryCardProps {
  entry: JournalEntry;
  isActive: boolean;
  onClick: () => void;
  onReprocess?: () => void;
}

export function JournalEntryCard({ entry, isActive, onClick, onReprocess }: JournalEntryCardProps) {
  const date = new Date(entry.entryDate);
  const title = entry.aiOutput?.call1?.title || "Journal Entry";
  const preview = entry.aiOutput?.call1?.oneSentenceSummary || 
    (entry.entryText.length > 100
      ? entry.entryText.substring(0, 100) + "..."
      : entry.entryText);
  
  const processingFailed =
    entry.generationStatus === "failed" ||
    entry.generationStatus === "partial";

  return (
    <Card
      className={`relative transition-all hover:shadow-md ${isActive
          ? "ring-2 ring-primary shadow-md"
          : "hover:ring-1 hover:ring-input"
        }`}
    >
      <CardContent className="pt-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-muted-foreground shrink-0" />
            <span className="text-xs text-muted-foreground">
              {date.toLocaleDateString("en-US", {
                month: "short",
                day: "numeric",
                year: date.getFullYear() !== new Date().getFullYear() ? "numeric" : undefined,
              })}
            </span>
          </div>
          {entry.aiOutput?.call1 && <Sparkles className="h-3 w-3 text-accent shrink-0" />}
        </div>

        <h3 className="font-medium text-sm">
          <CardTitleButton
            className="underline-offset-4 hover:underline aria-[current=true]:underline"
            id={`journal-title-${entry.id}`}
            aria-current={isActive || undefined}
            aria-describedby={`journal-preview-${entry.id}`}
            onClick={onClick}
          >
            {title}
          </CardTitleButton>
        </h3>

        <p id={`journal-preview-${entry.id}`} className="text-xs text-muted-foreground line-clamp-2">
          {preview}
        </p>
        
        {entry.generationStatus === "pending" && (
          <p className="mt-1 text-xs text-muted-foreground">
            {entry.statusUnknown ? "Checking reflection status…" : "Reflection in progress"}
          </p>
        )}
        {processingFailed && (
          <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs status-text--warning italic">
              {entry.generationStatus === "partial"
                ? "AI reflection incomplete"
                : "AI reflection unavailable"}
            </p>
            {onReprocess && (
              <Button variant="outline" size="sm" className="relative z-10 min-h-11" onClick={onReprocess}
                aria-describedby={`journal-title-${entry.id}`}>
                <RefreshCw className="h-3 w-3" />
                Retry
              </Button>
            )}
          </div>
        )}
        <JournalTags tags={entry.tags} limit={3} />
      </CardContent>
    </Card>
  );
}

export function JournalTags({ tags, limit = tags.length }: { tags: string[]; limit?: number }) {
  if (!tags.length) return null;
  return (
    <p className="mt-2 text-xs text-muted-foreground">
      Tags: {tags.slice(0, limit).map(tag => tag.split(":")[1] ?? tag).join(", ")}
      {tags.length > limit && ` +${tags.length - limit}`}
    </p>
  );
}
