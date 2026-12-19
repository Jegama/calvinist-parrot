// app/kids-discipleship/components/MonthlyReviewSection.tsx
// Section E: Monthly Review Dashboard with stats and notes
"use client";

import { useState, useRef, useCallback } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { formatMonthLabel, useMonthlyVisions } from "./planQueries";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import {
  Heart,
  AlertCircle,
  TrendingUp,
  TrendingDown,
  BarChart3,
  Check,
  Loader2,
  Save,
} from "lucide-react";

interface LogStats {
  nurtureCount: number;
  admonitionCount: number;
  pendingTagReviews: number;
  topHeartIssues: string[];
  topVirtues: string[];
  topDevelopmentalAreas: string[];
}

interface Props {
  userId: string;
  memberId: string;
  childName: string;
}

async function fetchPrayerFocus(memberId: string) {
  const res = await fetch(
    `/api/kids-discipleship/prayer-focus?memberId=${memberId}&daysBack=30`
  );
  if (!res.ok) throw new Error("Failed to fetch stats");
  return res.json();
}

async function updateReviewNotes(
  memberId: string,
  yearMonth: string,
  reviewNotes: string
): Promise<void> {
  const res = await fetch("/api/kids-discipleship/monthly-vision", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      memberId,
      yearMonth,
      reviewNotes,
    }),
  });
  if (!res.ok) throw new Error("Failed to save review notes");
}

export function MonthlyReviewSection({ userId, memberId, childName }: Props) {
  const queryClient = useQueryClient();
  // Track timeout for cleanup
  const savedTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const [edit, setEdit] = useState<{ memberId: string; yearMonth: string; text: string } | null>(null);
  const [notesSaved, setNotesSaved] = useState(false);

  // Cleanup timeout helper
  const cleanupTimeouts = useCallback(() => {
    if (savedTimeoutRef.current !== null) {
      clearTimeout(savedTimeoutRef.current);
      savedTimeoutRef.current = null;
    }
  }, []);

  // Fetch stats from prayer focus API
  const { data: focusData, isLoading: statsLoading } = useQuery({
    queryKey: ["kids-discipleship", "prayer-focus", memberId],
    queryFn: () => fetchPrayerFocus(memberId),
    enabled: !!userId && !!memberId,
    staleTime: 1000 * 60 * 5,
  });

  const stats: LogStats = focusData?.stats || {
    nurtureCount: 0,
    admonitionCount: 0,
    pendingTagReviews: 0,
    topHeartIssues: [],
    topVirtues: [],
    topDevelopmentalAreas: [],
  };

  // Fetch monthly vision for review notes
  const { data: visionData, isLoading: visionLoading } = useMonthlyVisions(userId, memberId);

  const currentYearMonth = visionData?.currentYearMonth;
  const currentVision = visionData?.visions?.find(
    (v: { yearMonth: string }) => v.yearMonth === currentYearMonth
  );

  // A refresh at midnight must never move unfinished notes to the following month.
  const notes = edit?.memberId === memberId ? edit : null;
  const period = notes?.yearMonth ?? currentYearMonth;
  const month = period && formatMonthLabel(period);
  const monthChanged = notes && currentYearMonth !== period;

  const saveNotesMutation = useMutation({
    networkMode: "always",
    mutationFn: () => updateReviewNotes(memberId, period, notes?.text ?? currentVision?.reviewNotes ?? ""),
    onSuccess: () => {
      setNotesSaved(true);
      setEdit(null);
      // Clear any existing timeout before setting a new one
      cleanupTimeouts();
      savedTimeoutRef.current = setTimeout(() => {
        setNotesSaved(false);
      }, 2000);
      queryClient.invalidateQueries({ queryKey: ["kids-discipleship", "monthly-vision", memberId] });
    },
  });

  const isLoading = statsLoading || visionLoading;
  const totalLogs = stats.nurtureCount + stats.admonitionCount;
  const hasData = totalLogs > 0;

  if (isLoading) {
    return (
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Skeleton className="h-5 w-5 rounded" />
            <Skeleton className="h-6 w-48" />
          </div>
          <Skeleton className="h-4 w-36 mt-1" />
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <Skeleton className="h-24 w-full rounded-lg" />
            <Skeleton className="h-24 w-full rounded-lg" />
          </div>
          <Skeleton className="h-20 w-full rounded-lg" />
          <Skeleton className="h-16 w-full rounded-lg" />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="@container [overflow-wrap:anywhere]">
      <CardHeader>
        <CardTitle role="heading" aria-level={2} className="flex items-center gap-2">
          <BarChart3 className="h-5 w-5 shrink-0 text-accent" />
          Monthly review for {childName}{month && ` · ${month}`}
        </CardTitle>
        <CardDescription>Summary of the last 30 days</CardDescription>
      </CardHeader>

      <CardContent className="@max-2xs:px-2">
        {!hasData && !notes ? (
          <div className="text-center py-8 text-muted-foreground">
            <BarChart3 className="h-8 w-8 mx-auto mb-3 opacity-50" />
            <p>No data yet for the dashboard.</p>
          </div>
        ) : (
          <div className="space-y-6">
            {/* Win/Struggle counts */}
            <div className="grid grid-cols-1 @2xs:grid-cols-2 gap-4">
              <div className="p-4 rounded-xl bg-success/10 border border-success/20 text-center">
                <div className="flex items-center justify-center gap-2 mb-1">
                  <TrendingUp className="h-5 w-5 text-success" />
                  <span className="text-2xl font-bold text-success">{stats.nurtureCount}</span>
                </div>
                <p className="text-xs font-medium uppercase tracking-wider text-success">Nurture Moments</p>
              </div>
              <div className="p-4 rounded-xl bg-destructive/10 border border-destructive/20 text-center">
                <div className="flex items-center justify-center gap-2 mb-1">
                  <TrendingDown className="h-5 w-5 text-destructive" />
                  <span className="text-2xl font-bold text-destructive">{stats.admonitionCount}</span>
                </div>
                <p className="text-xs font-medium uppercase tracking-wider text-destructive">Admonition Moments</p>
              </div>
            </div>

            <div className="space-y-1 text-sm text-muted-foreground">
              <p>Both Nurture and Admonition entries can show growth. A child’s honest confession counts here too.</p>
              {stats.pendingTagReviews > 0 && (
                <p>
                  {stats.pendingTagReviews === 1 ? "1 log has" : `${stats.pendingTagReviews} logs have`} tags awaiting review.
                  {" "}Choose Review tags in the log to include them in these patterns.
                </p>
              )}
            </div>

            {/* Top patterns */}
            <div className="grid gap-4 sm:grid-cols-2">
              {stats.topHeartIssues.length > 0 && (
                <div className="p-5 rounded-xl border border-warning/30 bg-warning/5">
                  <h4 className="text-xs font-bold uppercase tracking-wider flex items-center gap-2 mb-3 text-warning">
                    <AlertCircle className="h-4 w-4" aria-hidden="true" />
                    Top Heart Issues
                  </h4>
                  <div className="flex flex-wrap gap-2" role="list" aria-label="Top heart issues observed">
                    {stats.topHeartIssues.map((issue) => (
                      <Badge key={issue} variant="outline" className="border-warning/30 bg-warning/5 text-warning" role="listitem">
                        {issue}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}

              {stats.topVirtues.length > 0 && (
                <div className="p-5 rounded-xl border border-success/30 bg-success/5">
                  <h4 className="text-xs font-bold uppercase tracking-wider flex items-center gap-2 mb-3 text-success">
                    <Heart className="h-4 w-4" aria-hidden="true" />
                    Top Virtues
                  </h4>
                  <div className="flex flex-wrap gap-2" role="list" aria-label="Top virtues observed">
                    {stats.topVirtues.map((virtue) => (
                      <Badge key={virtue} variant="outline" className="border-success/30 bg-success/5 text-success" role="listitem">
                        {virtue}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}

              {stats.topDevelopmentalAreas.length > 0 && (
                <div className="p-5 rounded-xl border border-primary/20 bg-primary/5 sm:col-span-2">
                  <h4 className="text-xs font-bold uppercase tracking-wider flex items-center gap-2 mb-3 text-primary">
                    <TrendingUp className="h-4 w-4" aria-hidden="true" />
                    Key Developmental Areas
                  </h4>
                  <div className="flex flex-wrap gap-2" role="list" aria-label="Key developmental areas observed">
                    {stats.topDevelopmentalAreas.map((area) => (
                      <Badge
                        key={area}
                        variant="outline"
                        className="border-primary/30 bg-primary/5 text-primary"
                        role="listitem"
                      >
                        {area}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Ratio indicator */}
            {hasData && (
              <div className="p-5 rounded-xl border bg-card/50">
                <h4 className="text-sm font-medium mb-3">Nurture/Admonition Ratio</h4>
                <div className="h-4 rounded-full bg-destructive overflow-hidden flex">
                  <div
                    className="h-full bg-success ring-2 ring-card"
                    style={{
                      width: `${(stats.nurtureCount / totalLogs) * 100}%`,
                    }}
                  />
                </div>
                <div className="flex flex-wrap justify-between text-xs text-muted-foreground mt-2">
                   <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-success"></span> {Math.round((stats.nurtureCount / totalLogs) * 100)}% nurture</span>
                   <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-destructive"></span> {Math.round((stats.admonitionCount / totalLogs) * 100)}% admonition</span>
                </div>
              </div>
            )}

            {/* What to adjust next month */}
            <div className="p-5 rounded-xl border bg-muted/30">
              <h4 className="text-sm font-semibold mb-2">What to Adjust Next Month</h4>
              <p className="text-xs text-muted-foreground mb-3">
                Based on your observations, what would you like to focus on or change?
              </p>
              <Textarea
                aria-label={month ? `Review notes for ${childName} · ${month}` : `Review notes for ${childName}`}
                placeholder="E.g., Focus more on patience during mealtimes, introduce new bedtime routine..."
                value={notes?.text ?? currentVision?.reviewNotes ?? ""}
                readOnly={!currentYearMonth || !!monthChanged || saveNotesMutation.isPending}
                onChange={(e) => {
                  setEdit({ memberId, yearMonth: currentYearMonth, text: e.target.value });
                  setNotesSaved(false);
                }}
                rows={3}
                className="resize-none bg-input-bg"
              />
              {!currentYearMonth ? (
                <p role="alert">We couldn’t load the review month. Reload to try again.</p>
              ) : monthChanged ? (
                <div className="mt-3 space-y-2">
                  <p role="alert">{month} has ended. Copy your notes before discarding them.</p>
                  <Button variant="outline" className="h-auto min-h-11 whitespace-normal" onClick={() => setEdit(null)}>
                    Discard notes and open {formatMonthLabel(currentYearMonth)}
                  </Button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 mt-3">
                  <Button
                    variant="outline"
                    className="h-auto min-h-11 max-w-full whitespace-normal"
                    onClick={() => saveNotesMutation.mutate()}
                    disabled={saveNotesMutation.isPending || !notes}
                  >
                    {saveNotesMutation.isPending ? (
                      <Loader2 className="h-4 w-4 animate-spin mr-2" />
                    ) : notesSaved ? (
                      <Check className="h-4 w-4 mr-2 text-success" />
                    ) : (
                      <Save className="h-4 w-4 mr-2" />
                    )}
                    {notesSaved ? "Saved!" : `Save ${month} notes for ${childName}`}
                  </Button>
                  {notes && <span className="text-xs text-muted-foreground">Unsaved changes</span>}
                  {saveNotesMutation.isError && <p role="alert">We couldn’t save your notes. Try again.</p>}
                </div>
              )}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
