// app/journal/components/SuggestedRequestsPanel.tsx
// Displays suggested prayer requests from Call 2 with "Add" buttons
// Phase 4: Now passes linkedJournalEntryId for cross-linking

import { suggestionKey } from "@/app/prayer-tracker/suggestion-key";
import { fetchUnifiedRequests } from "@/app/prayer-tracker/api";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Check, Plus, Loader2, HandHeart, Info } from "lucide-react";
import type { Call2Output } from "@/types/journal";
import { BibleVerse } from "@/components/BibleVerse";

interface SuggestedRequestsPanelProps {
  call2: Call2Output;
  hasHousehold: boolean;
  entryId: string; // Phase 4: Journal entry ID for cross-linking
}

async function addPrayerRequest(
  requestText: string,
  notes: string | null,
  linkedScripture: string | null,
  linkedJournalEntryId: string
): Promise<void> {
  const res = await fetch("/api/prayer-tracker/requests", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      requestText,
      notes,
      linkedScripture,
      linkedToFamily: "household", // API expects "household" or a familyId
      linkedJournalEntryId, // Phase 4: Cross-link to journal entry
    }),
  });
  if (!res.ok) throw new Error("Failed to add prayer request");
}

export function SuggestedRequestsPanel({ call2, hasHousehold, entryId }: SuggestedRequestsPanelProps) {
  const queryClient = useQueryClient();
  const queryKey = ["prayer-requests", "suggestions", entryId] as const;

  const existing = useQuery({
    queryKey,
    enabled: hasHousehold && Boolean(call2.suggestedPrayerRequests?.length),
    // The tracker or a partner can delete a request while this journal is open.
    staleTime: 0,
    refetchInterval: 15_000,
    queryFn: async () => {
      const result = await fetchUnifiedRequests();
      if (!result.success) throw new Error(result.error);
      return result.data
        .filter(item => item.linkedJournalEntryId === entryId)
        .map(item => item.suggestionKey ?? suggestionKey(entryId, item.requestText, item.notes, item.linkedScripture, item.subjectMemberId));
    },
  });

  const addMutation = useMutation({
    mutationFn: (params: { title: string; notes: string; linkedScripture: string | null; key: string }) =>
      addPrayerRequest(params.title, params.notes, params.linkedScripture, entryId),
    onSuccess: (_, variables) => {
      // A failed refresh should not erase the successful save. A later
      // successful read replaces this cache, including a partner's deletions.
      queryClient.setQueryData<string[]>(queryKey, (keys = []) => [...keys, variables.key]);
      return queryClient.invalidateQueries({ queryKey });
    },
  });

  const requests = call2.suggestedPrayerRequests || [];

  if (requests.length === 0) {
    return null;
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="font-serif text-lg flex items-center gap-2">
          <HandHeart className="h-5 w-5 text-primary" />
          Suggested Prayer Requests
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          Everyone in your household can read the title, notes and Scripture you add to Prayer Tracker. Your journal entry stays private.
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        {!hasHousehold && (
          <div className="flex items-start gap-3 p-4 rounded-lg bg-primary/5 border border-primary/20">
            <Info className="h-5 w-5 text-primary shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="text-sm font-medium text-foreground mb-1">
                Create a household to add prayer requests
              </p>
              <p className="text-sm text-muted-foreground mb-3">
                The Prayer Tracker requires a shared family space. Create one from your profile to start tracking prayers together.
              </p>
              <Button size="sm" asChild>
                <Link href="/profile">
                  Go to Profile
                </Link>
              </Button>
            </div>
          </div>
        )}
        {addMutation.isError && <p role="alert">Couldn’t confirm the addition. You can safely retry.</p>}
        {requests.map((req, i) => {
          const key = suggestionKey(entryId, req.title, req.notes, req.linkedScripture);
          const isAdded = existing.data?.includes(key);
          const isAdding = addMutation.isPending && addMutation.variables?.key === key;

          return (
            <div
              key={key + i}
              className="flex flex-col sm:flex-row items-start gap-3 p-3 rounded-lg bg-muted/30"
            >
              <div className="flex-1">
                <p className="text-sm font-medium">{req.title}</p>
                <p className="text-sm text-muted-foreground mt-1">{req.notes}</p>
                {req.linkedScripture && (
                  <Badge variant="secondary" className="mt-2 text-xs [&_button]:no-underline">
                    <BibleVerse reference={req.linkedScripture} />
                  </Badge>
                )}
              </div>
              {hasHousehold && (
                <Button
                  variant={isAdded ? "ghost" : "outline"}
                  size="sm"
                  disabled={isAdded || addMutation.isPending || existing.isLoading}
                  onClick={() => addMutation.mutate({
                    title: req.title,
                    notes: req.notes,
                    linkedScripture: req.linkedScripture,
                    key,
                  })}
                >
                {isAdding ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : isAdded ? (
                  <>
                    <Check className="h-4 w-4 mr-1" />
                    Added
                  </>
                ) : (
                  <>
                    <Plus className="h-4 w-4 mr-1" />
                    Add to household
                  </>
                )}
                </Button>
              )}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
