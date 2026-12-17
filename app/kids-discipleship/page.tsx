// app/kids-discipleship/page.tsx
// Heritage Journal - Kids Discipleship main page with child tabs
"use client";

import { useState, useMemo, useEffect, useRef, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { JournalRemovalWarning, JournalSession } from "@/components/journal-session";
import { confirmJournalNavigation, journalAtRisk, journalPeriods, journalScope, journalSelectionKey, readJournalDraft, subscribeJournalDraft } from "@/lib/journal-draft";
import { ProtectedView } from "@/components/ProtectedView";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Baby,
  BookOpen,
  Check,
  Users,
} from "lucide-react";
import { formatAge, getAgeBracket, AGE_BRACKET_CONFIG } from "@/utils/ageUtils";
import { AnnualPlanSection } from "./components/AnnualPlanSection";
import { MonthlyVisionSection } from "./components/MonthlyVisionSection";
import { LogsSection } from "./components/LogsSection";
import { MonthlyReviewSection } from "./components/MonthlyReviewSection";
import { PrayerFocusSection } from "./components/PrayerFocusSection";
import { SectionErrorBoundary } from "@/components/section-error-boundary";
import Link from "next/link";

// Types
interface ChildMember {
  id: string;
  displayName: string;
  birthdate: string | null;
  isChild: boolean;
}

interface SpaceData {
  id: string;
  spaceName: string;
  members: ChildMember[];
}

interface HouseholdResponse {
  space: SpaceData | null;
  membership: unknown;
}

type Selection = { memberId: string; planYear?: number };

function restoredSelection(key: string): Selection | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? "null");
    return typeof saved?.memberId === "string" ? saved : null;
  } catch {
    return null;
  }
}

// API functions
async function fetchHousehold(): Promise<HouseholdResponse | null> {
  const res = await fetch(`/api/prayer-tracker/spaces`);
  if (res.status >= 500 || res.status === 429) throw new Error("Could not refresh household.");
  if (!res.ok) return null;
  return res.json();
}

async function fetchProgressionState(memberId: string) {
  const res = await fetch(`/api/kids-discipleship/progression-state?memberId=${memberId}`);
  // Keep a confirmed first log visible through a temporary setup outage.
  if (res.status >= 500 || res.status === 429) throw new Error("Could not refresh journal setup.");
  if (!res.ok) return null;
  return res.json() as Promise<{
    hasAnnualPlan: boolean;
    hasMonthlyVision: boolean;
    hasLogs: boolean;
  }>;
}

export default function KidsDiscipleshipPage() {
  return (
    <JournalSession>
      <JournalRemovalWarning />
      <HeritageJournal />
    </JournalSession>
  );
}

function HeritageJournal() {
  const { user, draftGeneration } = useAuth();
  const selectionKey = journalSelectionKey(user?.$id ?? "", draftGeneration);
  const [selection, setSelection] = useState(() => restoredSelection(selectionKey));
  const [restoring, setRestoring] = useState(true);
  const [scrollToAnnualPlan, setScrollToAnnualPlan] = useState(false);
  const currentYear = new Date().getFullYear();
  const nextYear = currentYear + 1;
  const activeTab = useRef<HTMLButtonElement>(null);
  const atRisk = useSyncExternalStore(subscribeJournalDraft,
    () => !!user && journalAtRisk(user.$id, draftGeneration), () => false);
  const logsRef = useRef<HTMLDivElement>(null);
  const canJumpToLogs = useRef(true);

  // A cached roster can outlive access, including for the default child.
  const household = useQuery({
    queryKey: ["kids-discipleship", "household", user?.$id],
    queryFn: () => fetchHousehold(),
    enabled: !!user?.$id,
    staleTime: 1000 * 60 * 5,
    refetchOnMount: restoring ? "always" : true,
    networkMode: "always",
    retry: false,
  });
  if (restoring && household.isFetchedAfterMount && household.isSuccess) setRestoring(false);
  // A later temporary outage should not unmount already-authorized editors.
  const householdLoading = household.isLoading || (restoring && !household.isFetchedAfterMount);
  const householdData = restoring ? null : household.data;

  // Filter to only children - memoize to avoid useEffect dependency issues
  const children = useMemo(
    () => householdData?.space?.members?.filter((m) => m.isChild) || [],
    [householdData?.space?.members]
  );

  function rememberSelection(next: Selection) {
    setSelection(next);
    try {
      sessionStorage.setItem(selectionKey, JSON.stringify(next));
    } catch {
      // Keep the current selection usable when storage is blocked.
    }
  }

  const hasNextYearDraft = (memberId: string) => !!user && !!memberId && !!readJournalDraft(journalScope({
    userId: user.$id, kind: "annual", memberId, period: nextYear,
  }, draftGeneration));

  const handleChildSelect = (childId: string) => {
    canJumpToLogs.current = false;
    if (!user || !confirmJournalNavigation(user.$id, draftGeneration)) return;
    setScrollToAnnualPlan(false);
    rememberSelection({ memberId: childId, planYear: hasNextYearDraft(childId) ? nextYear : undefined });
  };

  // Never query or render a remembered ID outside this account’s household children.
  const selectedChild = children.find(child => child.id === selection?.memberId);
  const currentChildId = (selectedChild ?? children[0])?.id;
  const planYear = selectedChild && (selection?.planYear === currentYear || selection?.planYear === nextYear)
    ? selection.planYear : undefined;

  useEffect(() => {
    const tab = activeTab.current;
    const list = tab?.parentElement;
    if (!tab || !list) return;
    const reveal = () => {
      const item = tab.getBoundingClientRect();
      const bounds = list.getBoundingClientRect();
      if (item.left < bounds.left) list.scrollLeft += item.left - bounds.left;
      else if (item.right > bounds.right) list.scrollLeft += item.right - bounds.right;
    };
    reveal();
    window.addEventListener("resize", reveal);
    return () => window.removeEventListener("resize", reveal);
  }, [currentChildId]);

  const hasLogDraft = useSyncExternalStore(subscribeJournalDraft,
    () => !!user && !!currentChildId && !!readJournalDraft(journalScope({
      userId: user.$id, kind: "log", memberId: currentChildId,
    }, draftGeneration)), () => false);

  const nextYearDraft = hasNextYearDraft(currentChildId);
  const hasDraft = (kind: "annual" | "monthly") => !!user && !!currentChildId && journalPeriods({
    userId: user.$id, kind, memberId: currentChildId,
  }, draftGeneration).length > 0;
  const hasPlanDraft = hasDraft("annual");
  const hasVisionDraft = hasDraft("monthly");

  // Fetch progression state for the active child
  const { data: progressionState } = useQuery({
    queryKey: ["kids-discipleship", "progression", user?.$id, currentChildId],
    queryFn: () => fetchProgressionState(currentChildId),
    enabled: !!user?.$id && !!currentChildId,
    staleTime: 1000 * 60 * 2, // 2 minutes
  });

  // Never move a link or tab between the parent's first touch and the click.
  useEffect(() => {
    const stop = () => { canJumpToLogs.current = false; };
    const events = ["pointerdown", "touchstart", "keydown", "focusin", "wheel"];
    for (const event of events) window.addEventListener(event, stop, { capture: true, passive: true });
    return () => {
      for (const event of events) window.removeEventListener(event, stop, true);
    };
  }, []);

  // Offer the usual log position only on an idle return, after the cards render.
  useEffect(() => {
    if (!progressionState?.hasLogs || planYear || hasPlanDraft || hasVisionDraft) return;
    const timer = setTimeout(() => {
      if (!canJumpToLogs.current || !logsRef.current || window.scrollY > 0) return;
      canJumpToLogs.current = false;
      const contractedHeaderHeight = 64;
      const breathingRoom = 24;
      window.scrollTo({
        top: logsRef.current.getBoundingClientRect().top - contractedHeaderHeight - breathingRoom,
        behavior: "instant",
      });
    }, 800);
    return () => clearTimeout(timer);
  }, [progressionState?.hasLogs, planYear, hasPlanDraft, hasVisionDraft]);

  // Get age bracket info for active child
  const getChildBracketInfo = (child: ChildMember) => {
    if (!child.birthdate) return null;
    const bracket = getAgeBracket(child.birthdate);
    if (!bracket) return null;
    return AGE_BRACKET_CONFIG[bracket];
  };

  const handleOpenPlan = (year: number) => {
    rememberSelection({ memberId: currentChildId, planYear: year });
    setScrollToAnnualPlan(true);
  };

  if (!user) return <ProtectedView />;

  return (
    <>
      <div className="container mx-auto px-4 sm:px-6 py-8 min-h-[calc(100vh-var(--app-header-height))] [overflow-wrap:anywhere]">
        {/* Header */}
        <header className="mb-8">
          <div className="flex flex-col gap-4 mb-4 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h1 className="text-3xl font-serif font-bold text-foreground mb-2">
                Heritage Journal
              </h1>
              <p className="text-muted-foreground">
                Building faith with your children
              </p>
            </div>
            <Button variant="outline" asChild className="h-auto min-h-11 w-full whitespace-normal text-center sm:w-auto">
              <Link href="/kids-discipleship/framework">
                <BookOpen aria-hidden="true" />
                View our Plan of Discipleship Framework
              </Link>
            </Button>
          </div>
        </header>

        {/* Loading state */}
        {householdLoading && (
          <div className="space-y-4">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-64 w-full" />
          </div>
        )}

        {!householdLoading && (!householdData || household.isError) && (
          <Card className="space-y-3 p-5" role="alert">
            <p>We couldn’t check your household.</p>
            <Button variant="outline" onClick={() => void household.refetch()}>Try again</Button>
          </Card>
        )}

        {/* No household */}
        {!householdLoading && householdData && !householdData.space && (
          <Card>
            <CardContent className="py-12 text-center">
              <Users className="h-12 w-12 mx-auto text-muted-foreground mb-4" />
              <h2 className="text-xl font-semibold mb-2">No Household Found</h2>
              <p className="text-muted-foreground mb-4">
                Create a household from your profile page to start tracking your
                children&apos;s discipleship.
              </p>
              <Link href="/profile">
                <Button>Go to Profile</Button>
              </Link>
            </CardContent>
          </Card>
        )}

        {/* No children */}
        {!householdLoading && householdData?.space && children.length === 0 && (
          <Card>
            <CardContent className="py-12 text-center">
              <Baby className="h-12 w-12 mx-auto text-muted-foreground mb-4" />
              <h2 className="text-xl font-semibold mb-2">No Children Added</h2>
              <p className="text-muted-foreground mb-4">
                Add children to your household from your profile page to start using
                Heritage Journal.
              </p>
              <Link href="/profile">
                <Button>Add Children in Profile</Button>
              </Link>
            </CardContent>
          </Card>
        )}

        {/* Main content with child tabs */}
        {!householdLoading && children.length > 0 && (
          <Tabs
            value={currentChildId || undefined}
            onValueChange={handleChildSelect}
            activationMode={atRisk ? "manual" : "automatic"}
            className="following-child:mt-6"
          >
            {/* Child tabs */}
            <TabsList className="flex flex-nowrap overflow-x-auto h-auto gap-3 bg-transparent p-1 mb-8 w-full justify-start pb-2 -mx-4 px-4 sm:mx-0 sm:px-1">
              {children.map((child) => {
                const bracketInfo = getChildBracketInfo(child);
                return (
                  <TabsTrigger
                    key={child.id}
                    ref={child.id === currentChildId ? activeTab : undefined}
                    value={child.id}
                    className="group shrink-0 scroll-mx-1 flex flex-col items-start gap-1.5 px-4 py-3 h-auto min-w-[140px] max-w-full whitespace-normal text-left rounded-xl border border-control bg-card text-card-foreground shadow-xs hover:border-primary data-[state=active]:border-primary data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:no-underline"
                  >
                    <div className="flex w-full flex-wrap items-center gap-2">
                      <span className="font-serif font-bold text-lg tracking-tight">{child.displayName}</span>
                      {child.birthdate && (
                        <span className="text-xs font-sans font-normal text-muted-foreground group-data-[state=active]:text-primary-foreground">
                          {formatAge(child.birthdate)}
                        </span>
                      )}
                      <Check aria-hidden="true" className="invisible ml-auto size-4 group-data-[state=active]:visible" />
                    </div>
                    {bracketInfo && (
                      <Badge
                        variant="outline"
                        className="text-[10px] min-h-5 font-bold tracking-wide border-0 bg-accent/10 text-accent group-data-[state=active]:bg-primary-foreground/15 group-data-[state=active]:text-primary-foreground"
                      >
                        {bracketInfo.label}
                      </Badge>
                    )}
                  </TabsTrigger>
                );
              })}
            </TabsList>

            {/* Content for each child */}
            {children.map((child) => (
              <TabsContent key={child.id} value={child.id} className="space-y-8">
                {child.id === currentChildId && <>
                {/* Age bracket guidance */}
                {child.birthdate && getAgeBracket(child.birthdate) && (
                  <Alert className="bg-accent/10 border-accent/30">
                    <div className="flex items-start gap-3">
                      <BookOpen className="h-4 w-4 text-accent shrink-0 mt-1" />
                      <AlertDescription>
                        <strong>{AGE_BRACKET_CONFIG[getAgeBracket(child.birthdate)!].label}:</strong>{" "}
                        {AGE_BRACKET_CONFIG[getAgeBracket(child.birthdate)!].description}
                      </AlertDescription>
                    </div>
                  </Alert>
                )}

                {/* Section A: Annual Plan */}
                <SectionErrorBoundary fallbackTitle="Error loading Annual Plan">
                  {[currentYear, nextYear].map(year => (
                    year === currentYear || planYear === year || nextYearDraft
                  ) && (
                    <AnnualPlanSection
                      key={year}
                      year={year}
                      calendarYear={currentYear}
                      userId={user.$id}
                      memberId={child.id}
                      childName={child.displayName}
                      scrollToAndEdit={scrollToAnnualPlan && planYear === year}
                      onScrollHandled={() => setScrollToAnnualPlan(false)}
                    />
                  ))}
                </SectionErrorBoundary>

                {/* Section B: Monthly Vision - Show after Annual Plan exists */}
                {(progressionState?.hasAnnualPlan || hasVisionDraft) && (
                  <SectionErrorBoundary fallbackTitle="Error loading Monthly Vision">
                    <MonthlyVisionSection
                      recoveryOnly={!progressionState?.hasAnnualPlan}
                      userId={user.$id}
                      memberId={child.id}
                      childName={child.displayName}
                      childBirthdate={child.birthdate}
                    />
                  </SectionErrorBoundary>
                )}

                {/* A new month gates starting a log, never reading or finishing one. */}
                {(progressionState?.hasMonthlyVision || progressionState?.hasLogs || hasLogDraft) && (
                  <div ref={logsRef}>
                    <SectionErrorBoundary fallbackTitle="Error loading Logs">
                      <LogsSection
                        recoveryOnly={!progressionState?.hasMonthlyVision}
                        userId={user.$id}
                        memberId={child.id}
                        childName={child.displayName}
                      />
                    </SectionErrorBoundary>
                  </div>
                )}

                {/* Section D: Monthly Review Dashboard - Show after first log */}
                {progressionState?.hasLogs && (
                  <SectionErrorBoundary fallbackTitle="Error loading Monthly Review">
                    <MonthlyReviewSection
                      userId={user.$id}
                      memberId={child.id}
                      childName={child.displayName}
                    />
                  </SectionErrorBoundary>
                )}

                {/* Section E: Prayer Focus - Show after first log */}
                {progressionState?.hasLogs && (
                  <SectionErrorBoundary fallbackTitle="Error loading Prayer Focus">
                    <PrayerFocusSection
                      userId={user.$id}
                      memberId={child.id}
                      childName={child.displayName}
                      childBirthdate={child.birthdate}
                      onOpenPlan={handleOpenPlan}
                    />
                  </SectionErrorBoundary>
                )}
                </>}
              </TabsContent>
            ))}
          </Tabs>
        )}
      </div>
    </>
  );
}
