"use client";

import Link from "next/link";
import { Suspense, useCallback, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { ProtectedView } from "@/components/ProtectedView";
import { LayoutDashboard, ListChecks, Users2 } from "lucide-react";
import { HouseholdSetup } from "./components/HouseholdSetup";
import type { UnifiedRequest } from "./types";
import { RotationCard } from "./components/RotationCard";
import { FamilySection } from "./components/FamilySection";
import { RequestsSection } from "./components/RequestsSection";
import { FamilySheet } from "./components/FamilySheet";
import { RequestSheet } from "./components/RequestSheet";
import { FamilyDetailDialog } from "./components/FamilyDetailDialog";
import { OverviewSection } from "./components/OverviewSection";
import { usePrayerSpace } from "./hooks/use-prayer-space";
import { useFamilyManager } from "./hooks/use-family-manager";
import { useRequestManager } from "./hooks/use-request-manager";
import { useRotationWorkflow } from "./hooks/use-rotation-workflow";
import { useSpaceSync } from "./hooks/use-space-sync";

function PrayerTrackerContent({ user, loading: authLoading }: Pick<ReturnType<typeof useAuth>, "user" | "loading">) {
  const queryClient = useQueryClient();

  const { spaceName, members, families, requests, showSavedRequest, refreshAll, session, isCurrentUserSpaceLoaded } =
    usePrayerSpace({ user, authLoading });

  const refreshLists = useCallback(async () => {
    // A partner or a retry can already have recorded this action. Refresh
    // profile totals from the server instead of counting successful responses.
    if (user) void queryClient.invalidateQueries({ queryKey: ["profile-overview", user.$id] });
    const refreshed = await refreshAll({ silent: true });
    if (refreshed) void queryClient.invalidateQueries({ queryKey: ["prayer-tracker", "overview"] });
    return refreshed;
  }, [refreshAll, queryClient, user]);

  const familyManager = useFamilyManager({ user, families, refreshLists });
  const rotationWorkflow = useRotationWorkflow({
    session, members, families, requests, refresh: refreshLists,
  });

  const [selectedFamilyId, setSelectedFamilyId] = useState<string | null>(null);
  const selectedFamily = families.find(family => family.id === selectedFamilyId) ?? null;

  const router = useRouter();
  const searchParams = useSearchParams();
  const tab = searchParams.get("tab");
  const activeTab = tab === "requests" || tab === "families" ? tab : "overview";
  const handleTabChange = useCallback((value: string) => {
    router.push(`/prayer-tracker?tab=${value}`, { scroll: false });
  }, [router]);

  const requestTrigger = useRef<HTMLButtonElement | null>(null);
  const savedRequest = useRef<UnifiedRequest | null>(null);
  const requestManager = useRequestManager({
    user,
    refreshLists,
    onFamilyRequestCreated: saved => {
      showSavedRequest(saved);
      savedRequest.current = saved;
      setSelectedFamilyId(saved.familyId ?? null);
      if (!saved.familyId) handleTabChange("requests");
    },
  });

  function addRequest(familyId: string, trigger: HTMLButtonElement) {
    requestTrigger.current = trigger;
    savedRequest.current = null;
    requestManager.openNewRequestSheet(familyId);
  }

  function editRequest(item: UnifiedRequest, trigger: HTMLButtonElement) {
    requestTrigger.current = trigger;
    savedRequest.current = null;
    requestManager.openRequestSheet(item);
  }

  function restoreRequestFocus(event: Event) {
    event.preventDefault();
    const saved = savedRequest.current;
    const trigger = requestTrigger.current;
    // A partner's update can remove the trigger while the sheet is open.
    const target = saved
      ? document.getElementById(`family-detail-request-${saved.id}`)
      : trigger?.isConnected ? trigger : null;
    (target ?? document.querySelector<HTMLElement>("[data-family-heading]")
      ?? document.getElementById("family-directory-search")
      ?? document.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]'))?.focus();
  }

  useSpaceSync({
    enabled: Boolean(user) && isCurrentUserSpaceLoaded,
    onRemoteChange: refreshLists,
  });

  const memberNames = useMemo(() => {
    const names = members.map((member) => member.displayName).join(" & ");
    return names || "Invite your spouse from your profile";
  }, [members]);

  const authFallback = (
    <Card className="max-w-2xl mx-auto mt-8 mb-8">
      <CardHeader>
        <CardTitle>Prayer Tracker</CardTitle>
      </CardHeader>
      <CardContent>
        <p>Checking your session… redirecting to login if needed.</p>
      </CardContent>
    </Card>
  );

  if (!user) {
    return <ProtectedView fallback={authFallback} />;
  }

  if (!isCurrentUserSpaceLoaded || spaceName === undefined) {
    return (
      <ProtectedView fallback={authFallback}>
        <Card className="max-w-2xl mx-auto mt-8 mb-8">
          <CardHeader>
            <CardTitle>Prayer Tracker</CardTitle>
          </CardHeader>
          <CardContent>
            <p role="status">{isCurrentUserSpaceLoaded ? "Couldn’t load your household. Retrying…" : "Loading your family space..."}</p>
          </CardContent>
        </Card>
      </ProtectedView>
    );
  }

  if (!spaceName) {
    return (
      <ProtectedView fallback={authFallback}>
        <div className="container mx-auto px-4 sm:px-6 py-8 min-h-[calc(100vh-var(--app-header-height))]">
          <header className="mb-8">
            <div className="flex flex-col gap-4 mb-4 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <h1 className="text-3xl font-serif font-bold text-foreground mb-2">
                  Prayer Tracker
                </h1>
                <p className="text-muted-foreground">
                  Track and pray for your family together
                </p>
              </div>
            </div>
          </header>

          <HouseholdSetup refresh={refreshLists} />
        </div>
      </ProtectedView>
    );
  }

  return (
    <ProtectedView fallback={authFallback}>
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
        <header className="mb-8">
          <div className="flex flex-col gap-4 mb-4 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h1 className="text-3xl font-serif font-bold text-foreground mb-2 [overflow-wrap:anywhere]">{spaceName}</h1>
              <p className="text-muted-foreground">Prayer partners: {memberNames}</p>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
              <Button asChild variant="outline" className="w-full sm:w-auto">
                <Link href="/prayer-tracker/family-worship">Why Family Worship?</Link>
              </Button>
            </div>
          </div>
        </header>

        <div className="space-y-6">
          <Tabs value={activeTab} onValueChange={handleTabChange} className="w-full">
            <TabsList className="grid h-auto w-full grid-cols-3 bg-primary/5 p-1 dark:bg-muted/50 [&>button]:min-h-11 [&>button]:whitespace-normal [&>button]:px-1 [&>button]:[overflow-wrap:anywhere]">
              <TabsTrigger 
                value="overview" 
                className="flex items-center gap-2 data-[state=active]:bg-primary/10 data-[state=active]:text-primary data-[state=active]:shadow-none dark:data-[state=active]:bg-background dark:data-[state=active]:text-foreground"
              >
                <LayoutDashboard className="hidden h-4 w-4 sm:block" />
                <span>Overview</span>
              </TabsTrigger>
              <TabsTrigger 
                value="requests" 
                className="flex items-center gap-2 data-[state=active]:bg-primary/10 data-[state=active]:text-primary data-[state=active]:shadow-none dark:data-[state=active]:bg-background dark:data-[state=active]:text-foreground"
              >
                <ListChecks className="hidden h-4 w-4 sm:block" />
                <span>Requests</span>
              </TabsTrigger>
              <TabsTrigger 
                value="families" 
                className="flex items-center gap-2 data-[state=active]:bg-primary/10 data-[state=active]:text-primary data-[state=active]:shadow-none dark:data-[state=active]:bg-background dark:data-[state=active]:text-foreground"
              >
                <Users2 className="hidden h-4 w-4 sm:block" />
                <span>Families</span>
              </TabsTrigger>
            </TabsList>

            <TabsContent value="overview" className="mt-6 space-y-6">
              <RotationCard
                key={session?.rotation?.id ?? "idle"}
                session={session}
                onStart={rotationWorkflow.computeRotation}
                error={rotationWorkflow.error}
                rotation={rotationWorkflow.rotation}
                members={members}
                familyAssignments={rotationWorkflow.familyAssignments}
                personalSelections={rotationWorkflow.personalSelections}
                isConfirming={rotationWorkflow.busy}
                hasSelections={rotationWorkflow.hasSelections}
                onFamilyAssignmentChange={rotationWorkflow.handleFamilyAssignmentChange}
                onPersonalSelectionChange={rotationWorkflow.handlePersonalSelectionChange}
                onCancelRotation={rotationWorkflow.handleCancelRotation}
                onConfirmRotation={rotationWorkflow.confirmRotation}
              />
              <OverviewSection userId={user.$id} />
            </TabsContent>

            <TabsContent value="requests" className="mt-6">
              <RequestsSection
                className="w-full"
                requests={requests}
                families={families}
                newRequest={requestManager.newRequest}
                requestFormError={requestManager.requestFormError}
                answeringRequestId={requestManager.answeringRequestId}
                onNewRequestChange={requestManager.handleNewRequestChange}
                onCreateRequest={requestManager.createRequest}
                onEditRequest={editRequest}
                onMarkAnswered={requestManager.markRequestAnswered}
              />
            </TabsContent>

            <TabsContent value="families" className="mt-6">
              <FamilySection
                className="w-full"
                newFamily={familyManager.newFamily}
                familyFormError={familyManager.familyFormError}
                categories={familyManager.categories}
                categoryFilter={familyManager.categoryFilter}
                familySearch={familyManager.familySearch}
                filteredFamilies={familyManager.filteredFamilies}
                onNewFamilyChange={familyManager.handleNewFamilyChange}
                onCreateFamily={familyManager.createFamily}
                onCategoryFilterChange={familyManager.setCategoryFilter}
                onFamilySearchChange={familyManager.setFamilySearch}
                onAddRequest={addRequest}
                onEditFamily={familyManager.openFamilySheet}
                onViewFamilyDetail={(family) => setSelectedFamilyId(family.id)}
              />
            </TabsContent>
          </Tabs>
        </div>

        <FamilySheet
          name={families.find(f => f.id === familyManager.familySheet.id)?.familyName ?? ""}
          requestCount={families.find(f => f.id === familyManager.familySheet.id)?._count?.requests ?? 0}
          isOpen={familyManager.isFamilySheetOpen}
          categories={familyManager.categories}
          sheetState={familyManager.familySheet}
          isLoading={familyManager.familySheetLoading}
          error={familyManager.familySheetError}
          onOpenChange={(open) => {
            if (!open) familyManager.closeFamilySheet();
          }}
          onUpdate={familyManager.handleFamilySheetChange}
          onSave={familyManager.saveFamilySheet}
          onArchive={familyManager.archiveFamily}
          onRestore={familyManager.restoreFamily}
          version={session?.version}
          onDelete={() => session && familyManager.deleteFamily(session.version)}
        />

        <RequestSheet
          name={requests.find(r => r.id === requestManager.requestSheet.id)?.requestText ?? ""}
          isOpen={requestManager.isRequestSheetOpen}
          sheetState={requestManager.requestSheet}
          families={families}
          pendingAction={requestManager.requestSheetAction}
          error={requestManager.requestSheetError}
          answeringRequestId={requestManager.answeringRequestId}
          onToggleStatus={async (nextStatus) => {
            if (nextStatus === "ACTIVE" && requestManager.requestSheet.id) {
              const originalLink =
                requestManager.requestSheet.originalLinkedToFamily ?? requestManager.requestSheet.linkedToFamily;
              const isHouseholdRequest = originalLink === "household";
              await requestManager.reopenRequest(requestManager.requestSheet.id, isHouseholdRequest);
            }
          }}
          onOpenChange={(open: boolean) => {
            if (!open && requestManager.requestSheetAction !== "saving") requestManager.closeRequestSheet();
          }}
          onCloseAutoFocus={restoreRequestFocus}
          onUpdate={requestManager.handleRequestSheetChange}
          onSave={requestManager.saveRequestSheet}
          onMarkAnswered={() => {
            if (requestManager.requestSheet.id) {
              const isHouseholdRequest = requestManager.requestSheet.originalLinkedToFamily === "household";
              requestManager.markRequestAnswered(requestManager.requestSheet.id, isHouseholdRequest);
            }
          }}
          onDelete={() => {
            if (requestManager.requestSheet.id) {
              const isHouseholdRequest = requestManager.requestSheet.originalLinkedToFamily === "household";
              requestManager.deleteRequest(requestManager.requestSheet.id, isHouseholdRequest);
            }
          }}
        />

        <FamilyDetailDialog
          isOpen={Boolean(selectedFamily)}
          family={selectedFamily}
          requests={requests}
          answeringRequestId={requestManager.answeringRequestId}
          onOpenChange={(open) => {
            if (!open) setSelectedFamilyId(null);
          }}
          onAddRequest={addRequest}
          onEditRequest={editRequest}
          onMarkAnswered={(requestId) => requestManager.markRequestAnswered(requestId, false)}
        />
      </div>
    </ProtectedView>
  );
}

export default function PrayerTrackerPage() {
  const { user, loading } = useAuth();
  return (
    <Suspense fallback={
      <Card className="max-w-2xl mx-auto mt-8 mb-8">
        <CardHeader>
          <CardTitle>Prayer Tracker</CardTitle>
        </CardHeader>
        <CardContent>
          <p>Loading...</p>
        </CardContent>
      </Card>
    }>
      <PrayerTrackerContent key={user?.$id} user={user} loading={loading} />
    </Suspense>
  );
}
