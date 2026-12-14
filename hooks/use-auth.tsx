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
  type ReactNode,
} from "react";
import { chatLogoutKey, clearQuestionDrafts } from "@/lib/question-draft";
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
  const [identity, setIdentity] = useState<SessionIdentity>({ user: null, profile: null, verificationEmailSent: false });
  const [loading, setLoading] = useState(true);
  const queryClient = useQueryClient();
  const activeUserId = useRef<string | undefined>(undefined);
  const authRevision = useRef(0);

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
    // sessionStorage is tab-local. Notify other open tabs without broadcasting
    // any draft content, and avoid restoring a signed-out page from bfcache.
    const onStorage = (event: StorageEvent) => {
      if (event.key !== chatLogoutKey) return;
      clearQuestionDrafts();
      window.location.reload();
    };
    let lastLogout: string | null = null;
    try {
      lastLogout = window.localStorage.getItem(chatLogoutKey);
      // A tab on another site missed the storage event. Check its own marker
      // before the initial session lookup can enable draft restoration.
      if (lastLogout && window.sessionStorage.getItem(chatLogoutKey) !== lastLogout) {
        clearQuestionDrafts();
        window.sessionStorage.setItem(chatLogoutKey, lastLogout);
      }
    } catch { /* Storage may be disabled. */ }
    const onShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      try {
        if (lastLogout !== window.localStorage.getItem(chatLogoutKey)) {
          clearQuestionDrafts();
          window.location.reload();
        }
      } catch { /* Storage may be disabled. */ }
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", onShow);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", onShow);
    };
  }, []);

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
      clearQuestionDrafts();
      try { window.localStorage.setItem(chatLogoutKey, crypto.randomUUID()); } catch { /* Storage may be disabled. */ }
    }
    queryClient.clear();
    window.location.href = "/";
  }, [queryClient]);

  const value = useMemo(
    () => ({
      ...identity, displayName: identity.profile?.displayName || identity.user?.name || "",
      loading, refresh, setUser, updateProfile, updateCredentials, logout,
    }),
    [identity, loading, refresh, setUser, updateProfile, updateCredentials, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
