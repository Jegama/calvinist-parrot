"use client";

import { useEffect, useRef } from "react";
import { trackEngagement } from "@/lib/analytics/engagement-client";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { BibleVerse } from "@/components/BibleVerse";
import { ConfirmAction } from "./ConfirmAction";
import { Rotation, Member, PrayerSession } from "../types";
import { formatRelative, formatTimeSince } from "../utils";

// Member color assignments for visual grouping
// Using brand colors: Warm Gold, Deep Teal, Royal Purple, Sage Green, Mint Green
const MEMBER_COLORS = [
  "hsl(var(--chart-1))", // Warm Gold - Gospel clarity and joy
  "hsl(var(--chart-2))", // Deep Teal - Trust and theological depth
  "hsl(var(--chart-3))", // Royal Purple - Dignity and wisdom
  "hsl(var(--chart-4))", // Sage Green - Growth and peace
  "hsl(var(--chart-5))", // Mint Green - Refreshing and modern
];

const getMemberColor = (memberId: string, members: Member[]): string => {
  const index = members.findIndex((m) => m.id === memberId);
  return index >= 0 ? MEMBER_COLORS[index % MEMBER_COLORS.length] : "transparent";
};

type RotationCardProps = {
  rotation: Rotation | null;
  session: PrayerSession | null;
  error: string | null;
  onStart: () => void;
  members: Member[];
  familyAssignments: Record<string, string>;
  personalSelections: Record<string, boolean>;
  isConfirming: boolean;
  hasSelections: boolean;
  onFamilyAssignmentChange: (familyId: string, value: string) => void;
  onPersonalSelectionChange: (requestId: string, value: boolean) => void;
  onCancelRotation: () => void;
  onConfirmRotation: (shown?: Promise<void>) => void;
};

export function RotationCard({
  rotation, session, onStart, error,
  members,
  familyAssignments,
  personalSelections,
  isConfirming,
  hasSelections,
  onFamilyAssignmentChange,
  onPersonalSelectionChange,
  onCancelRotation,
  onConfirmRotation,
}: RotationCardProps) {
  const flowId = rotation?.flowId;
  const shown = useRef<Promise<void> | undefined>(undefined);
  useEffect(() => {
    shown.current = undefined;
    if (!flowId) return;
    const recordWhenVisible = () => {
      if (document.visibilityState !== "visible") return;
      shown.current = trackEngagement("prayer", "rotation_shown", flowId);
      document.removeEventListener("visibilitychange", recordWhenVisible);
    };
    document.addEventListener("visibilitychange", recordWhenVisible);
    recordWhenVisible();
    return () => document.removeEventListener("visibilitychange", recordWhenVisible);
  }, [flowId]);

  const receipt = session?.receipt;
  const name = (id?: string) => members.find(member => member.id === id)?.displayName ?? "a household member";

  return (
    <Card className="[overflow-wrap:anywhere]">
      <CardHeader className="space-y-2">
        <CardTitle className="text-2xl font-serif">
          {rotation ? "Shared prayer session" : "Pray together"}
        </CardTitle>
        {rotation && (
          <CardDescription role="status">
            Started by {name(session?.rotation?.startedById)}{session?.rotation && (
              <> on {new Date(session.rotation.createdAt).toLocaleDateString()}</>
            )}. Changes appear for everyone in your household.
            When you finish, one person can mark the session as prayed for everyone.
          </CardDescription>
        )}
        {receipt && (
          <div role="status" className="rounded-xl bg-primary/10 px-4 py-3 text-sm">
            {rotation && <p className="mb-1 text-xs font-semibold uppercase tracking-wide">Previous session</p>}
            <p className="font-medium">Prayer recorded by {name(receipt.confirmedById)}</p>
            <p>{new Date(receipt.confirmedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</p>
            <p>{receipt.familyCount} {receipt.familyCount === 1 ? "family" : "families"} · {receipt.requestCount} {receipt.requestCount === 1 ? "request" : "requests"}</p>
          </div>
        )}
        {!rotation && !receipt && (
          <CardDescription>
            Prepare one rotation for your household. Everyone can open Prayer Tracker to follow along and change assignments.
          </CardDescription>
        )}
      </CardHeader>
      <CardContent className="space-y-6">
        {!rotation ? (
          <>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <Button onClick={onStart} disabled={isConfirming || !session} className="w-full sm:w-auto">
              {isConfirming ? "Preparing..." : receipt ? "Start another session" : "Prepare Tonight's Rotation"}
            </Button>
            <p className="text-sm text-muted-foreground">
              {members.length < 2 && "Invite someone from your profile to pray together. "}
              <BibleVerse reference="Deuteronomy 6:6-7" /> · <BibleVerse reference="Psalm 78:4-7" />
            </p>
          </>
        ) : (
          <>
            <div className="space-y-4">
              {/* Simplified header for active state */}
              <div className="space-y-1">
                <h3 className="text-lg font-serif font-medium text-foreground">Family Intercession</h3>
                <p className="text-sm text-muted-foreground">Choose who will pray for each family or skip it for tonight.</p>
              </div>
              {rotation.families.length === 0 ? (
                <p className="text-sm text-muted-foreground">No active families in this session.</p>
              ) : (
                <div className="space-y-3">
                  {rotation.families.map((family) => {
                    const lastPrayedBy = members.find(member => member.id === family.lastPrayedBy?.id) ?? family.lastPrayedBy;
                    const assignedMemberId = familyAssignments[family.id] ?? "skip";
                    const memberColor =
                      assignedMemberId !== "skip" ? getMemberColor(assignedMemberId, members) : undefined;

                    return (
                      <div
                        key={family.id}
                        className="rounded-xl border border-border/60 bg-card p-4 shadow-xs transition-colors hover:border-primary/40"
                        style={
                          memberColor
                            ? {
                              borderLeftColor: memberColor,
                              borderLeftWidth: 4,
                              borderLeftStyle: "solid",
                            }
                            : undefined
                        }
                      >
                        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                          <div className="space-y-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="text-base font-serif font-semibold">{family.familyName}</p>
                              {family.categoryTag && (
                                <span className="inline-flex items-center rounded-full border border-border/70 bg-background/80 px-2 py-0.5 text-xs font-medium">
                                  {family.categoryTag}
                                </span>
                              )}
                            </div>
                            {family.parents && (
                              <p className="text-sm text-muted-foreground">Parents: {family.parents}</p>
                            )}
                            {Array.isArray(family.children) && family.children.length > 0 && (
                              <p className="text-sm text-muted-foreground">Children: {family.children.join(", ")}</p>
                            )}
                            <p className="text-xs text-muted-foreground">
                              Last prayed: {formatRelative(family.lastPrayedAt)} ({formatTimeSince(family.lastPrayedAt)}
                              ){lastPrayedBy?.displayName && ` - by ${lastPrayedBy.displayName}`}
                            </p>
                            {family.requests && family.requests.length > 0 && (
                              <div className="mt-3 space-y-2 rounded-lg border border-border/60 bg-muted/20 p-3">
                                <p className="text-xs font-semibold text-muted-foreground">
                                  Prayer requests for this family
                                </p>
                                {family.requests.map((req) => (
                                  <div key={req.id} className="space-y-1 rounded-md bg-background/80 p-2">
                                    <p className="text-sm font-medium">{req.requestText}</p>
                                    {req.notes && <p className="text-xs text-muted-foreground">{req.notes}</p>}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                          <Select
                            disabled={isConfirming}
                            value={familyAssignments[family.id] ?? "skip"}
                            onValueChange={(value) => onFamilyAssignmentChange(family.id, value)}
                          >
                            <SelectTrigger aria-label={`Who will pray for ${family.familyName}?`} className="w-full md:w-[220px]">
                              <SelectValue placeholder="Who is leading?" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="skip">Skip tonight</SelectItem>
                              {members.map((member) => (
                                <SelectItem key={member.id} value={member.id}>
                                  {member.displayName} 🙏
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <Separator />

            <div className="space-y-4">
              <div className="space-y-1">
                <h3 className="text-lg font-serif font-medium text-foreground">Our Household Requests</h3>
                <p className="text-sm text-muted-foreground">Uncheck any petitions you wish to postpone.</p>
              </div>
              {rotation.personal.length === 0 ? (
                <p className="text-sm text-muted-foreground">No active household requests in this session.</p>
              ) : (
                <div className="space-y-3">
                  {rotation.personal.map((item) => (
                    <label
                      key={item.id}
                      className="flex items-start gap-3 rounded-xl border border-border/60 bg-card px-4 py-3 shadow-xs transition-colors hover:border-primary/40"
                    >
                      <input
                        disabled={isConfirming}
                        type="checkbox"
                        className="mt-1 h-4 w-4"
                        checked={personalSelections[item.id] ?? false}
                        onChange={(event) => onPersonalSelectionChange(item.id, event.target.checked)}
                      />
                      <div className="space-y-1">
                        <p className="text-sm font-serif font-semibold">{item.requestText}</p>
                        {item.notes && <p className="text-xs text-muted-foreground">{item.notes}</p>}
                        <p className="text-xs text-muted-foreground">
                          Added {formatRelative(item.dateAdded)} - Last prayed {formatTimeSince(item.lastPrayedAt)}
                        </p>
                      </div>
                    </label>
                  ))}
                </div>
              )}
            </div>

            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <div className="flex flex-col gap-2 border-t pt-4 md:flex-row md:items-center md:justify-end">
              {/* An open confirmation applies only to the assignments that were reviewed. */}
              <ConfirmAction key={session?.version} label="Discard session" title="Discard this session for everyone?"
                description="Your household will lose these assignments. No prayers will be recorded."
                confirm="Discard session" disabled={isConfirming} onConfirm={onCancelRotation} />
              <Button onClick={() => onConfirmRotation(shown.current)} disabled={isConfirming || !hasSelections}>
                {isConfirming ? "Saving..." : "Mark as Prayed"}
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
