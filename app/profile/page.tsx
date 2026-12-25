// app/profile/page.tsx

"use client";

import { useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { ProtectedView } from "@/components/ProtectedView";
import { useAuth } from "@/hooks/use-auth";
import { answersLoginPath, isAnswersVisit } from "@/lib/mcp/auth-return";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toMembershipInfo, toPrayerSpace, type ProfileOverviewResponse } from "./types";
import { useProfileUiStore } from "./ui-store";
import { fetchProfileOverview, ProfileSessionError } from "./api";
import { AccountCredentials } from "./components/account-credentials";
import { ProfileCard } from "./components/profile-card";
import { MyChurchCard } from "./components/my-church-card";
import { PrayerJourneyCard } from "./components/prayer-journey-card";
import { TheologicalPreferencesCard } from "./components/theological-preferences-card";
import { FamilySpaceCard } from "./components/family-space-card";
import { PreviousQuestionsCard } from "./components/previous-questions-card";

export default function ProfilePage() {
  const resetUi = useProfileUiStore(state => state.resetUi);
  const { user, loading, identityUnavailable, refresh, displayName, updateProfile, logout } = useAuth();
  const router = useRouter();

  const queryClient = useQueryClient();
  const profileQueryKey = useMemo(() => ["profile-overview", user?.$id ?? "guest"], [user?.$id]);
  const profileOverview = useQuery({
    queryKey: profileQueryKey,
    enabled: Boolean(user?.$id),
    queryFn: async () => {
      const before = queryClient.getQueryData<ProfileOverviewResponse>(profileQueryKey);
      const overview = await fetchProfileOverview();
      if (!Array.isArray(overview.questions)) throw new Error("Missing question history");
      // Another window can switch accounts between the session and overview reads.
      // Never cache that response under the previous reader's key.
      if ((overview.profile && overview.profile.appwriteUserId !== user?.$id) ||
          overview.questions.some(question => question.userId !== user?.$id)) {
        throw new ProfileSessionError();
      }
      const latest = queryClient.getQueryData<ProfileOverviewResponse>(profileQueryKey);
      // A name or household refresh can predate a confirmed preference.
      if (overview.profile && latest?.profile && latest.profile.id === overview.profile.id) {
        if (latest.profile.denomination !== before?.profile?.denomination) {
          overview.profile.denomination = latest.profile.denomination;
        }
        if (latest.church !== before?.church) overview.church = latest.church;
      }
      return overview;
    },
    staleTime: 1000 * 60 * 5,
    retry: false,
  });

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
      if (!loading && !identityUnavailable) router.replace(isAnswersVisit() ? answersLoginPath : "/login");
    }
  }, [identityUnavailable, loading, resetUi, router, user]);

  const confirmDenomination = (denomination: string) => {
    queryClient.setQueryData<ProfileOverviewResponse>(profileQueryKey, current => current?.profile
      ? { ...current, profile: { ...current.profile, denomination } }
      : undefined);
  };

  const expired = profileOverview.error instanceof ProfileSessionError;
  const fallback = (
    <Card className="max-w-2xl mx-auto mt-8 mb-8">
      <CardHeader>
        <CardTitle>Profile</CardTitle>
      </CardHeader>
      <CardContent>
        {loading ? <p role="status">Checking your session…</p> : expired ? (
          <div className="space-y-3">
            <p role="alert">Your session may have expired or the account may have changed.</p>
            <Button asChild className="h-auto min-h-11 whitespace-normal text-center">
              <a href={isAnswersVisit() ? answersLoginPath : "/login"}>Sign in again</a>
            </Button>
          </div>
        ) : identityUnavailable ? (
          <div className="space-y-3">
            <p role="alert">We couldn’t check your account. Check your connection and try again.</p>
            <Button className="min-h-11" onClick={() => void refresh()}>Try again</Button>
          </div>
        ) : <p role="status">Taking you to sign in…</p>}
      </CardContent>
    </Card>
  );

  if (!user || expired) return fallback;

  return (
    <ProtectedView fallback={fallback}>
      {profileOverview.isPending && isAnswersVisit() && (
        <p className="mx-auto mt-8 max-w-sm" role="status">Loading your previous questions…</p>
      )}
      {profileOverview.isError && (
        <div className="mx-auto mt-4 max-w-sm" role="alert">
          <p>We couldn’t load your profile and previous answers.</p>
          <Button className="min-h-11" variant="link" onClick={() => profileOverview.refetch()}>Try again</Button>
        </div>
      )}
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

      {profileStats && (
        <MyChurchCard
          key={profileStats.id}
          profileId={profileStats.id}
          church={profileOverview.data?.church ?? null}
          onUpdate={church => queryClient.setQueryData<ProfileOverviewResponse>(profileQueryKey, current =>
            current?.profile?.id === profileStats.id ? { ...current, church } : undefined)}
        />
      )}

      {profileStats && (
        <TheologicalPreferencesCard key={`denomination:${user.$id}`} stats={profileStats} onUpdate={confirmDenomination} />
      )}

      <FamilySpaceCard
        key={`family:${user.$id}:${space?.id ?? ""}`}
        space={space}
        membership={membership}
        userName={profileStats?.displayName || displayName || "Member"}
        onUpdate={() => profileOverview.refetch()}
      />

      {profileStats && space && <PrayerJourneyCard stats={profileStats} />}

      {profileOverview.isSuccess && profileOverview.data.questions && (
        <PreviousQuestionsCard key={`answers:${user.$id}`} questions={profileOverview.data.questions} />
      )}
    </ProtectedView>
  );
}
