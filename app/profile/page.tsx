// app/profile/page.tsx

"use client";

import { useEffect, useMemo } from "react";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { ProtectedView } from "@/components/ProtectedView";
import { useAuth } from "@/hooks/use-auth";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toMembershipInfo, toPrayerSpace, type ProfileOverviewResponse } from "./types";
import { useProfileUiStore } from "./ui-store";
import { fetchProfileOverview } from "./api";
import { AccountCredentials } from "./components/account-credentials";
import { ProfileCard } from "./components/profile-card";
import { PrayerJourneyCard } from "./components/prayer-journey-card";
import { TheologicalPreferencesCard } from "./components/theological-preferences-card";
import { FamilySpaceCard } from "./components/family-space-card";
import { PreviousQuestionsCard } from "./components/previous-questions-card";

export default function ProfilePage() {
  const { resetUi, setSpaceNameInput } = useProfileUiStore();
  const { user, displayName, updateProfile, logout } = useAuth();

  const queryClient = useQueryClient();
  const profileQueryKey = useMemo(() => ["profile-overview", user?.$id ?? "guest"], [user?.$id]);
  const profileOverview = useQuery({
    queryKey: profileQueryKey,
    enabled: Boolean(user?.$id),
    queryFn: async () => {
      const revision = queryClient.getQueryState(profileQueryKey)?.dataUpdateCount;
      const overview = await fetchProfileOverview();
      const latest = queryClient.getQueryState<ProfileOverviewResponse>(profileQueryKey);
      // Only the denomination is updated locally. Let a name or household
      // refresh finish, preserving a choice confirmed after that read began.
      if (overview.profile && latest?.data?.profile && latest.dataUpdateCount !== revision) {
        overview.profile.denomination = latest.data.profile.denomination;
      }
      return overview;
    },
    staleTime: 1000 * 60 * 5,
  });

  const questions = profileOverview.data?.questions ?? [];
  const profileStats = profileOverview.data?.profile ?? null;

  const space = useMemo(() => {
    const rawSpace = profileOverview.data?.space ?? null;
    return rawSpace ? toPrayerSpace(rawSpace) : null;
  }, [profileOverview.data]);

  const membership = useMemo(() => {
    const rawMembership = profileOverview.data?.membership ?? null;
    return rawMembership ? toMembershipInfo(rawMembership) : null;
  }, [profileOverview.data]);

  useEffect(() => {
    if (!user) {
      resetUi();
    }
  }, [resetUi, user]);

  useEffect(() => {
    if (space) {
      setSpaceNameInput(space.spaceName ?? "");
    } else {
      setSpaceNameInput("");
    }
  }, [setSpaceNameInput, space]);

  const confirmDenomination = (denomination: string) => {
    queryClient.setQueryData<ProfileOverviewResponse>(profileQueryKey, current => current?.profile
      ? { ...current, profile: { ...current.profile, denomination } }
      : undefined);
  };

  const fallback = (
    <Card className="max-w-2xl mx-auto mt-8 mb-8">
      <CardHeader>
        <CardTitle>Profile</CardTitle>
      </CardHeader>
      <CardContent>
        <p>Checking your session… you&apos;ll be redirected to login if needed.</p>
      </CardContent>
    </Card>
  );

  if (!user) {
    return <ProtectedView fallback={fallback} />;
  }

  return (
    <ProtectedView fallback={fallback}>
      <ProfileCard
        key={user.$id}
        profile={profileOverview.data?.profile}
        name={profileStats?.displayName || displayName}
        labels={user.labels}
        onUpdate={async () => {
          const updated = await profileOverview.refetch({ throwOnError: true });
          if (updated.data?.profile) updateProfile(user.$id, updated.data.profile);
        }}
        onLogout={logout}
      >
        <AccountCredentials />
      </ProfileCard>

      {profileOverview.isError && !profileOverview.data && (
        <div className="mx-auto mt-4 max-w-sm" role="alert">
          <p>Your profile details could not be loaded.</p>
          <button className="underline" onClick={() => profileOverview.refetch()}>Try again</button>
        </div>
      )}

      {profileStats && (
        <TheologicalPreferencesCard key={`denomination:${user.$id}`} stats={profileStats} onUpdate={confirmDenomination} />
      )}

      <FamilySpaceCard
        space={space}
        membership={membership}
        userName={profileStats?.displayName || displayName || "Member"}
        onUpdate={() => profileOverview.refetch()}
      />

      {profileStats && space && <PrayerJourneyCard stats={profileStats} />}

      <PreviousQuestionsCard questions={questions} />
    </ProtectedView>
  );
}
