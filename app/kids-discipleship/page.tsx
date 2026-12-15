// app/kids-discipleship/page.tsx
// Heritage Journal - Kids Discipleship main page with child tabs
"use client";

import { useState, useMemo, useEffect, useRef, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { JournalRemovalWarning, JournalSession } from "@/components/journal-session";
import { confirmJournalNavigation, journalAtRisk, journalPeriods, journalScope, readJournalDraft, subscribeJournalDraft } from "@/lib/journal-draft";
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

// API functions
async function fetchHousehold(): Promise<HouseholdResponse | null> {
  const res = await fetch(`/api/prayer-tracker/spaces`);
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
  const [activeChildId, setActiveChildId] = useState<string | null>(null);
  const [nextPlan, setNextPlan] = useState<string | null>(null);
  const [scrollToAnnualPlan, setScrollToAnnualPlan] = useState(false);
  const nextYear = new Date().getFullYear() + 1;
  const atRisk = useSyncExternalStore(subscribeJournalDraft,
    () => !!user && journalAtRisk(user.$id, draftGeneration), () => false);
  const logsRef = useRef<HTMLDivElement>(null);
  const hasScrolledRef = useRef(false);

  // Fetch household data with children
  const { data: householdData, isLoading: householdLoading } = useQuery({
    queryKey: ["kids-discipleship", "household", user?.$id],
    queryFn: () => fetchHousehold(),
    enabled: !!user?.$id,
    staleTime: 1000 * 60 * 5,
  });

  // Filter to only children - memoize to avoid useEffect dependency issues
  const children = useMemo(
    () => householdData?.space?.members?.filter((m) => m.isChild) || [],
    [householdData?.space?.members]
  );

  // Handle child selection
  const handleChildSelect = (childId: string) => {
    if (user && confirmJournalNavigation(user.$id, draftGeneration)) setActiveChildId(childId);
  };

  // Get the active child or default to first
  const currentChildId = activeChildId || children[0]?.id;

  const hasLogDraft = useSyncExternalStore(subscribeJournalDraft,
    () => !!user && !!currentChildId && !!readJournalDraft(journalScope({
      userId: user.$id, kind: "log", memberId: currentChildId,
    }, draftGeneration)), () => false);

  const nextYearDraft = !!user && !!currentChildId && !!readJournalDraft(journalScope({
    userId: user.$id, kind: "annual", memberId: currentChildId, period: nextYear,
  }, draftGeneration));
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

  // Smart scrolling: scroll to Logs section for returning users (those who have logs)
  useEffect(() => {
    if (
      progressionState?.hasLogs &&
      logsRef.current &&
      !hasScrolledRef.current &&
      !scrollToAnnualPlan && !hasPlanDraft && !hasVisionDraft
    ) {
      // Delay scroll to ensure all cards above are fully rendered
      const timer = setTimeout(() => {
        if (logsRef.current) {
          const contractedHeaderHeight = 64; // Typical contracted header height
          const breathingRoom = 24;

          // Calculate position accounting for contracted header
          const elementTop = logsRef.current.getBoundingClientRect().top + window.scrollY;
          const scrollToPosition = elementTop - contractedHeaderHeight - breathingRoom;

          window.scrollTo({
            top: scrollToPosition,
            behavior: "smooth"
          });
          hasScrolledRef.current = true;
        }
      }, 800);
      return () => clearTimeout(timer);
    }
  }, [progressionState?.hasLogs, scrollToAnnualPlan, hasPlanDraft, hasVisionDraft]);

  // Get age bracket info for active child
  const getChildBracketInfo = (child: ChildMember) => {
    if (!child.birthdate) return null;
    const bracket = getAgeBracket(child.birthdate);
    if (!bracket) return null;
    return AGE_BRACKET_CONFIG[bracket];
  };

  // Handler for "Create Next Year Plan" from PrayerFocusSection
  const handleCreateNextYearPlan = () => {
    setNextPlan(currentChildId);
    setScrollToAnnualPlan(true);
    // The AnnualPlanSection will handle scrolling and opening edit mode
    // when it detects the scrollToAnnualPlan prop
  };

  if (!user) return <ProtectedView />;

  return (
    <>
      <div className="container mx-auto px-4 sm:px-6 py-8 min-h-[calc(100vh-var(--app-header-height))]">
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
            <Button variant="outline" asChild className="w-full sm:w-auto">
              <Link href="/kids-discipleship/framework">View our Plan of Discipleship Framework</Link>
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

        {/* No household */}
        {!householdLoading && !householdData?.space && (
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
            <TabsList className="flex flex-nowrap overflow-x-auto h-auto gap-3 bg-transparent p-0 mb-8 w-full justify-start pb-2 -mx-4 px-4 sm:mx-0 sm:px-0">
              {children.map((child) => {
                const bracketInfo = getChildBracketInfo(child);
                return (
                  <TabsTrigger
                    key={child.id}
                    value={child.id}
                    className="group shrink-0 flex flex-col items-start gap-1.5 px-5 py-3 h-auto min-w-[140px] rounded-xl border border-transparent bg-muted/30 hover:bg-muted/60 data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-md transition-all ease-in-out duration-200"
                  >
                    <div className="flex items-center gap-2">
                      <span className="font-serif font-bold text-lg tracking-tight">{child.displayName}</span>
                      {child.birthdate && (
                        <span className="text-xs font-sans font-normal text-muted-foreground group-data-[state=active]:text-primary-foreground/90">
                          {formatAge(child.birthdate)}
                        </span>
                      )}
                    </div>
                    {bracketInfo && (
                      <Badge 
                        variant="secondary" 
                        className="text-[10px] h-5 font-bold tracking-wide border-0 bg-accent/10 text-accent group-data-[state=active]:bg-white/20 group-data-[state=active]:text-white"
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
                  <AnnualPlanSection
                    userId={user.$id}
                    memberId={child.id}
                    childName={child.displayName}
                  />
                  {(nextPlan === child.id || (child.id === currentChildId && nextYearDraft)) && (
                    <AnnualPlanSection
                      year={nextYear}
                      userId={user.$id}
                      memberId={child.id}
                      childName={child.displayName}
                      scrollToAndEdit={scrollToAnnualPlan}
                      onScrollHandled={() => setScrollToAnnualPlan(false)}
                    />
                  )}
                </SectionErrorBoundary>

                {/* Section B: Monthly Vision - Show after Annual Plan exists */}
                {(progressionState?.hasAnnualPlan || (child.id === currentChildId && hasVisionDraft)) && (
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
                {(progressionState?.hasMonthlyVision || progressionState?.hasLogs || (child.id === currentChildId && hasLogDraft)) && (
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
                      onCreateNextYearPlan={handleCreateNextYearPlan}
                    />
                  </SectionErrorBoundary>
                )}
              </TabsContent>
            ))}
          </Tabs>
        )}
      </div>
    </>
  );
}
