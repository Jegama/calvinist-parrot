"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { trackEngagement } from "@/lib/analytics/engagement-client";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { BibleVerse } from "@/components/BibleVerse";
import { ConfirmAction } from "./ConfirmAction";
import type { Family, Rotation, Member, PrayerSession } from "../types";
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

function groupFamilies(families: Family[], members: Member[], assignments: Record<string, string>) {
  const groups = members.map(({ id, displayName }, index) => ({
    id, displayName, color: MEMBER_COLORS[index % MEMBER_COLORS.length], families: [] as Family[],
  }));
  const skipped = { id: "skip", displayName: "Skip tonight", color: undefined, families: [] as Family[] };
  for (const family of families) {
    const group = groups.find(member => member.id === assignments[family.id]) ?? skipped;
    group.families.push(family);
  }
  // One list of keyed siblings keeps the same selector mounted when its assignment changes.
  return [...groups, skipped].flatMap(group => group.families.map((family, index) => ({
    family, assignedMemberId: group.id, memberColor: group.color, heading: index === 0 ? group.displayName : null,
  })));
}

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
                  {groupFamilies(rotation.families, members, familyAssignments).flatMap(({ family, assignedMemberId, memberColor, heading }, index) => {
                    const lastPrayedBy = members.find(member => member.id === family.lastPrayedBy?.id) ?? family.lastPrayedBy;

                    return [
                      heading !== null && (
                        <h4 key={`member-${assignedMemberId}`} className="pt-2 text-base font-semibold">
                          {heading}
                        </h4>
                      ),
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
                          <div className="min-w-0 space-y-2">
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
                          <FamilyAssignment
                            family={family}
                            position={index}
                            assignedMemberId={assignedMemberId}
                            members={members}
                            isConfirming={isConfirming}
                            onFamilyAssignmentChange={onFamilyAssignmentChange}
                          />
                        </div>
                      </div>,
                    ];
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
                        className="mt-1 h-4 w-4 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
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

function FamilyAssignment({
  family, position, assignedMemberId, members, isConfirming, onFamilyAssignmentChange,
}: Pick<RotationCardProps, "members" | "isConfirming" | "onFamilyAssignmentChange"> & {
  family: Family;
  position: number;
  assignedMemberId: string;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const pending = useRef(false);

  useLayoutEffect(() => {
    if (isConfirming) return;
    const button = trigger.current;
    // Disabling the trigger during a save can drop focus. Don't take it back
    // from someone who has moved to another control.
    if (pending.current && document.activeElement === document.body) button?.focus();
    pending.current = false;
    // A partner may move this control while focus is on its portaled options.
    if (button === document.activeElement || button?.getAttribute("aria-expanded") === "true") {
      button?.scrollIntoView?.({ block: "nearest" });
    }
  }, [assignedMemberId, position, isConfirming]);

  return (
    <Select
      disabled={isConfirming}
      value={assignedMemberId}
      onValueChange={value => {
        pending.current = true;
        onFamilyAssignmentChange(family.id, value);
      }}
    >
      <SelectTrigger
        ref={trigger}
        aria-label={`Who will pray for ${family.familyName}?`}
        className="h-11 w-full shrink-0 scroll-mt-[calc(var(--app-header-height)+1rem)] scroll-mb-2 md:w-[220px]"
        onFocus={event => event.currentTarget.scrollIntoView?.({ block: "nearest" })}
      >
        <SelectValue placeholder="Who is leading?" />
      </SelectTrigger>
      <SelectContent
        className="max-w-[calc(100vw-2rem)] [overflow-wrap:anywhere] [&_[role=option]]:min-h-11"
        onCloseAutoFocus={event => {
          if (document.activeElement !== document.body) event.preventDefault();
        }}
      >
        <SelectItem value="skip">Skip tonight</SelectItem>
        {members.map(member => (
          <SelectItem key={member.id} value={member.id}>
            {member.displayName} 🙏
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
