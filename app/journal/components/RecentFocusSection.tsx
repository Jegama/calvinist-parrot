// Displays recurring themes from recent Personal Journal entries.
"use client";

import { useQuery } from "@tanstack/react-query";
import { Lightbulb } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { journalHeaders, verifyJournalResponse } from "@/lib/journal-draft";

interface FocusResponse {
  recurringThemes: Array<{ theme: string; count: number; category: string }>;
  periodDays: number;
  entriesAnalyzed: number;
}

const focusDays = 30;

export function RecentFocusSection({ userId }: { userId: string }) {
  const { data, isLoading, error } = useQuery<FocusResponse>({
    queryKey: ["journal", "focus", userId],
    queryFn: async ({ signal }) => {
      const response = verifyJournalResponse(await fetch(`/api/journal/focus?days=${focusDays}`, {
        headers: await journalHeaders(userId), signal,
      }));
      if (!response.ok) throw new Error("Failed to fetch focus");
      return response.json();
    },
    staleTime: 1000 * 60 * 5,
    enabled: !!userId,
  });

  const days = data?.periodDays ?? focusDays;
  const themes = data?.recurringThemes?.filter(item => item.count > 1) ?? [];

  return (
    <Card className="@2xs:col-span-2">
      <CardContent className="pt-4">
        <h2 className="mb-2 flex items-center gap-2 text-sm text-muted-foreground">
          <Lightbulb className="h-4 w-4 shrink-0 text-accent" />
          Recent focus · Last {days} days
        </h2>
        {isLoading ? (
          <Skeleton className="h-6 w-24" />
        ) : error || !data ? (
          <p className="text-sm text-muted-foreground">We couldn’t load your recent focus.</p>
        ) : data.entriesAnalyzed === 0 ? (
          <p className="text-sm text-muted-foreground">No entries in the last {days} days.</p>
        ) : themes.length === 0 ? (
          <p className="text-sm text-muted-foreground">No recurring patterns detected yet.</p>
        ) : (
          <p className="text-sm [overflow-wrap:anywhere]">
            {themes.map(({ theme, count }) => `${theme} (${count})`).join(", ")}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
