import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as api from "../api";
import type { AppwriteUser, Family, Member, PrayerSession, UnifiedRequest } from "../types";

export type UsePrayerSpaceOptions = {
  user: AppwriteUser | null;
  authLoading: boolean;
};

type SpaceLoadState = {
  userId: string | null;
  ready: boolean;
};

export function usePrayerSpace({ user, authLoading }: UsePrayerSpaceOptions) {
  const [spaceName, setSpaceName] = useState<string | null>();
  const [spaceLoadState, setSpaceLoadState] = useState<SpaceLoadState>({ userId: null, ready: false });
  const [members, setMembers] = useState<Member[]>([]);
  const [families, setFamilies] = useState<Family[]>([]);
  const [requests, setRequests] = useState<UnifiedRequest[]>([]);
  const [session, setSession] = useState<PrayerSession | null>(null);
  const generation = useRef(0);
  const initializedForUser = useRef<string | null>(null);

  const markSpaceLoading = useCallback((userId: string) => {
    setSpaceLoadState({ userId, ready: false });
  }, []);

  const markSpaceReady = useCallback((userId: string) => {
    setSpaceLoadState({ userId, ready: true });
  }, []);

  const showSavedRequest = useCallback((request: UnifiedRequest) => {
    // Keep the confirmed write visible even if the subsequent list read fails.
    setRequests(current => current.some(item => item.id === request.id) ? current : [request, ...current]);
  }, []);

  const showSavedStatus = useCallback((before: UnifiedRequest, saved: UnifiedRequest) => {
    // Both endpoints return UTC ISO timestamps with milliseconds. A poll
    // may have seen an intermediate edit or an even newer status change.
    const revision = saved.dateUpdated;
    if (saved.id !== before.id || !revision) return;
    setRequests(current => current.map(item => item.id === saved.id && item.dateUpdated && item.dateUpdated < revision
      ? { ...item, requestText: saved.requestText, notes: saved.notes, status: saved.status,
          answeredAt: saved.answeredAt, lastPrayedAt: saved.lastPrayedAt,
          dateUpdated: revision, reopenId: saved.reopenId }
      : item));
  }, []);

  const refreshAll = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!user || user.$id !== initializedForUser.current) return false;
      const current = ++generation.current;
      if (!options?.silent) markSpaceLoading(user.$id);
      try {
        // Read the session version first. An update during the list reads will
        // invalidate this version, so an unseen change cannot be confirmed.
        const shared = await api.fetchSession();
        const [space, cards, prayers] = await Promise.all([
          api.fetchSpace(), api.fetchFamilies(), api.fetchUnifiedRequests(),
        ]);
        if (current !== generation.current || user.$id !== initializedForUser.current || !space.success) return false;
        if (!space.data) {
          setSpaceName(null);
          setMembers([]);
          setFamilies([]);
          setRequests([]);
          setSession(null);
          return true;
        }
        if (!shared.success || shared.data?.spaceId !== space.data.id || !cards.success || !prayers.success) return false;
        setSpaceName(space.data.spaceName);
        setMembers(space.data.members);
        setFamilies(cards.data);
        setRequests(prayers.data);
        setSession(shared.data);
        return true;
      } finally {
        if (initializedForUser.current === user.$id && !options?.silent) markSpaceReady(user.$id);
      }
    },
    [markSpaceLoading, markSpaceReady, user]
  );

  useEffect(() => {
    if (authLoading) return;

    const userId = user?.$id ?? null;
    if (initializedForUser.current === userId) return;
    initializedForUser.current = userId;
    setSpaceName(undefined);
    setSession(null);
    setMembers([]);
    setFamilies([]);
    setRequests([]);
    if (!user) {
      setSpaceLoadState({ userId: null, ready: false });
      return;
    }

    (async () => {
      try {
        await refreshAll();
      } catch (error) {
        console.error("Failed to load prayer tracker data", error);
      }
    })();
  }, [authLoading, refreshAll, user]);

  const isCurrentUserSpaceLoaded = useMemo(() => {
    if (!user) return false;
    return Boolean(spaceLoadState.ready && spaceLoadState.userId === user.$id);
  }, [spaceLoadState.ready, spaceLoadState.userId, user]);

  return {
    spaceName,
    members,
    families,
    requests,
    showSavedRequest,
    showSavedStatus,
    refreshAll,
    session,
    isCurrentUserSpaceLoaded,
  };
}
