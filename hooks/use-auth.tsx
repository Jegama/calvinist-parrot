"use client";

import type { Models } from "appwrite";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { clearJournalDrafts, journalAtRisk, subscribeJournalDraft } from "@/lib/journal-draft";
import { chatLogoutKey, clearQuestionDrafts, currentChatLogout, publishChatLogout } from "@/lib/question-draft";
import { useQueryClient } from "@tanstack/react-query";

export type AppwriteUser = Models.User<Models.Preferences>;
type ProfileSnapshot = { displayName: string; firstName?: string | null; firstNameNudgeShown?: boolean };
type AccountCredentials = Pick<AppwriteUser, "email" | "emailVerification" | "passwordUpdate">;
type AccountUpdate = { account?: AccountCredentials; verificationEmailSent?: boolean };

type SessionIdentity = {
  user: AppwriteUser | null;
  profile: ProfileSnapshot | null;
  verificationEmailSent: boolean;
};

type AuthContextValue = SessionIdentity & {
  displayName: string;
  loading: boolean;
  draftGeneration: string | null;
  refresh: (options?: { requireConfirmation?: boolean }) => Promise<boolean>;
  setUser: (nextUser: AppwriteUser | null, profile?: ProfileSnapshot | null, verificationEmailSent?: boolean) => void;
  updateProfile: (userId: string, profile: ProfileSnapshot) => void;
  updateCredentials: (userId: string, update: AccountUpdate) => void;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export type AuthResponse = {
  authenticated?: boolean;
  user?: AppwriteUser | null;
  profile?: ProfileSnapshot | null;
  verificationEmailSent?: boolean;
  error?: string;
};

async function readSession(signal?: AbortSignal): Promise<AuthResponse> {
  const response = await fetch("/api/auth/me", { method: "GET", cache: "no-store", signal });
  if (!response.ok) throw new Error("Failed to load auth state.");
  return response.json();
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [draftGeneration] = useState(currentChatLogout);
  const [retired, setRetired] = useState(false);
  const [identity, setIdentity] = useState<SessionIdentity>({ user: null, profile: null, verificationEmailSent: false });
  const [loading, setLoading] = useState(true);
  const queryClient = useQueryClient();
  const activeUserId = useRef<string | undefined>(undefined);
  const authRevision = useRef(0);

  // A same-document Back can leave the journal while the only copy of
  // a draft is still in this document. Keep the warning across routes.
  const atRisk = useSyncExternalStore(subscribeJournalDraft, journalAtRisk, () => false);
  useEffect(() => {
    if (!atRisk || retired) return;
    const warn = (event: BeforeUnloadEvent) => {
      if (!journalAtRisk()) return;
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [atRisk, retired]);

  const setUser = useCallback((user: AppwriteUser | null, profile?: ProfileSnapshot | null, verificationEmailSent = false) => {
    activeUserId.current = user?.$id;
    authRevision.current++;
    setIdentity({ user, profile: profile ?? null, verificationEmailSent });
    setLoading(false);
  }, []);

  const updateProfile = useCallback((userId: string, profile: ProfileSnapshot) => {
    if (activeUserId.current !== userId) return;
    authRevision.current++;
    setLoading(false);
    setIdentity((current) => current.user?.$id === userId ? { ...current, profile } : current);
  }, []);

  const updateCredentials = useCallback((userId: string, { account, verificationEmailSent }: AccountUpdate) => {
    if (activeUserId.current !== userId) return;
    authRevision.current++;
    setLoading(false);
    setIdentity((current) => current.user?.$id === userId
      ? {
        ...current,
        user: account ? { ...current.user, ...account } : current.user,
        verificationEmailSent: verificationEmailSent ?? current.verificationEmailSent,
      }
      : current);
  }, []);

  const refresh = useCallback(async (options?: { requireConfirmation?: boolean }) => {
    const revision = ++authRevision.current;
    setLoading(true);
    try {
      const payload = await readSession(options?.requireConfirmation ? AbortSignal.timeout(15_000) : undefined);
      if (revision !== authRevision.current) return false;
      if (options?.requireConfirmation &&
        payload.authenticated !== false && !(payload.authenticated === true && payload.user?.$id)) return false;
      setUser(payload.authenticated ? payload.user ?? null : null, payload.profile, payload.verificationEmailSent);
      return true;
    } catch {
      // An interrupted lookup on Back is not a sign-out. Leave the chat
      // masked and mounted until its owner can be checked again.
      if (revision === authRevision.current && !options?.requireConfirmation) setUser(null);
      return false;
    }
  }, [setUser]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (retired) return;
    // A newer document in the same tab can already have its own edits.
    // Clear only older generations, and never unmask this document's memory.
    try {
      if (draftGeneration && window.sessionStorage.getItem(chatLogoutKey) !== draftGeneration) {
        clearQuestionDrafts(draftGeneration);
        clearJournalDrafts(draftGeneration);
        window.sessionStorage.setItem(chatLogoutKey, draftGeneration);
      }
    } catch { /* Storage may be disabled. */ }
    const check = () => {
      const current = currentChatLogout();
      if (current === draftGeneration) return;
      flushSync(() => setRetired(true));
      clearQuestionDrafts(current);
      clearJournalDrafts(current);
      window.location.reload();
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === chatLogoutKey) check();
    };
    const onShow = (event: PageTransitionEvent) => { if (event.persisted) check(); };
    let channel: BroadcastChannel | undefined;
    try {
      channel = new window.BroadcastChannel(chatLogoutKey);
      channel.onmessage = check;
    } catch { /* Storage and focus listeners still apply. */ }
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", onShow);
    window.addEventListener("focus", check);
    return () => {
      channel?.close();
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", onShow);
      window.removeEventListener("focus", check);
    };
  }, [draftGeneration, retired]);

  const logout = useCallback(async () => {
    let signedOut = false;
    try {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      if (!response.ok) throw new Error("Failed to log out.");
      signedOut = true;
    } catch {
      // The session may have been revoked even if its response was lost.
      // Preserve drafts unless the server confirms the sign-out.
      const session = await readSession(AbortSignal.timeout(10_000)).catch(() => null);
      signedOut = session?.authenticated === false;
    }
    if (signedOut) {
      flushSync(() => setRetired(true));
      const confirmed = publishChatLogout(draftGeneration);
      clearQuestionDrafts(confirmed);
      clearJournalDrafts(confirmed);
    }
    queryClient.clear();
    window.location.href = "/";
  }, [draftGeneration, queryClient]);

  const value = useMemo(
    () => ({
      ...identity, displayName: identity.profile?.displayName || identity.user?.name || "",
      loading, draftGeneration, refresh, setUser, updateProfile, updateCredentials, logout,
    }),
    [identity, loading, draftGeneration, refresh, setUser, updateProfile, updateCredentials, logout],
  );

  return retired ? null : <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
