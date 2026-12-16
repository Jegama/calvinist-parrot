"use client";

import type { Models } from "appwrite";
import { usePathname } from "next/navigation";
import {
  Activity,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/button";
import { answersLoginPath, isAnswersVisit } from "@/lib/mcp/auth-return";
import { clearJournalDrafts, journalAtRisk, subscribeJournalDraft } from "@/lib/journal-draft";
import { accountDraftScope, chatLogoutKey, clearQuestionDrafts, currentChatLogout, publishChatLogout } from "@/lib/question-draft";
import { useQueryClient } from "@tanstack/react-query";

export type AppwriteUser = Models.User<Models.Preferences>;
type ProfileSnapshot = { displayName: string; firstName?: string | null; firstNameNudgeShown?: boolean };
type AccountCredentials = Pick<AppwriteUser, "email" | "emailVerification" | "passwordUpdate">;
type AccountUpdate = { account?: AccountCredentials; verificationEmailSent?: boolean };

type SessionIdentity = {
  user: AppwriteUser | null;
  profile: ProfileSnapshot | null;
  verificationEmailSent: boolean;
  identityUnavailable: boolean;
};

const unavailableIdentity: SessionIdentity = {
  user: null, profile: null, verificationEmailSent: false, identityUnavailable: true,
};

type AuthContextValue = SessionIdentity & {
  displayName: string;
  loading: boolean;
  initializing: boolean;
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

// Keep an interrupted sign-out visible on reload, without storing an account
// or any profile data. A new sign-out generation supersedes this marker.
const pendingSignOut = "parrot:pending-sign-out";
type AccountAction = "start" | "retry" | "check" | "stay" | "restore";
type AccountNotice = "pending" | "checking" | "active" | "unknown" | "changed" | "restoring" | "offline";

function pendingOwner(generation: string | null) {
  const prefix = (generation ?? "") + ":";
  try {
    const marker = window.sessionStorage.getItem(pendingSignOut);
    return marker?.startsWith(prefix) ? marker.slice(prefix.length) : null;
  } catch { return null; }
}

function forgetPendingSignOut(generation: string | null) {
  if (pendingOwner(generation) === null) return;
  try { window.sessionStorage.removeItem(pendingSignOut); } catch { /* Recheck if the tab reloads. */ }
}

async function rememberSignOut(generation: string | null, userId?: string) {
  const prefix = (generation ?? "") + ":";
  try {
    window.sessionStorage.setItem(pendingSignOut, prefix);
    if (!userId) return;
    const owner = await accountDraftScope(userId);
    if (pendingOwner(generation) === "") window.sessionStorage.setItem(pendingSignOut, prefix + owner);
  } catch { /* The in-memory check still works without storage. */ }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [draftGeneration] = useState(currentChatLogout);
  const [retired, setRetired] = useState(false);
  const [identity, setIdentity] = useState<SessionIdentity>(unavailableIdentity);
  const [loading, setLoading] = useState(true);
  const [initializing, setInitializing] = useState(true);
  const queryClient = useQueryClient();
  const activeUserId = useRef<string | undefined>(undefined);
  const authRevision = useRef(0);
  const [notice, setNotice] = useState<AccountNotice | null>(null);
  const activeCheck = useRef<{ posting: boolean } | null>(null);
  const suspended = useRef(false);
  const [away, setAway] = useState(false);
  const previousFocus = useRef<HTMLElement | null>(null);
  const pathname = usePathname();
  const [previousPath, setPreviousPath] = useState(pathname);
  const enteringProfile = pathname === "/profile" && pathname !== previousPath && !!identity.user && !notice;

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

  const applyIdentity = useCallback((next: SessionIdentity) => {
    activeUserId.current = next.user?.$id;
    authRevision.current++;
    setIdentity(next);
    setLoading(false);
  }, []);

  const setUser = useCallback((user: AppwriteUser | null, profile?: ProfileSnapshot | null, verificationEmailSent = false) => {
    applyIdentity({ user, profile: profile ?? null, verificationEmailSent, identityUnavailable: false });
  }, [applyIdentity]);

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
    // An interrupted sign-out owns the only identity lookup until resolved.
    if (activeCheck.current || pendingOwner(draftGeneration) !== null) return false;
    const revision = ++authRevision.current;
    setLoading(true);
    try {
      const payload = await readSession(AbortSignal.timeout(15_000));
      if (revision !== authRevision.current) return false;
      if (!(payload.authenticated === false && payload.user == null) &&
          !(payload.authenticated === true && typeof payload.user?.$id === "string" && payload.user.$id.trim())) {
        throw new Error("Could not confirm the current account.");
      }
      setUser(payload.authenticated ? payload.user ?? null : null, payload.profile, payload.verificationEmailSent);
      return true;
    } catch {
      // An interrupted lookup on Back is not a sign-out. Leave the chat
      // masked and mounted until its owner can be checked again.
      // A failed read must not restore a guest's saved work under an unknown owner.
      if (revision === authRevision.current && !options?.requireConfirmation) applyIdentity(unavailableIdentity);
      return false;
    }
  }, [applyIdentity, draftGeneration, setUser]);

  const verifyAccount = useCallback(async (check: { posting: boolean }) => {
    const revision = authRevision.current;
    const session = await readSession(AbortSignal.timeout(10_000)).catch(() => null);
    if (session?.authenticated === false && session.user == null) return "ended";
    if (session?.authenticated !== true || !session.user?.$id) return "unknown";

    // The tab can be reloaded while a prior sign-out is still unresolved.
    const sameAccount = activeUserId.current
      ? activeUserId.current === session.user.$id
      : pendingOwner(draftGeneration) === await accountDraftScope(session.user.$id).catch(() => undefined);
    if (!sameAccount) return "changed";
    // A save can finish while Profile is hidden. Confirm the owner without
    // overwriting that newer name or account update with an older snapshot.
    if (activeCheck.current === check && revision === authRevision.current) {
      setUser(session.user, session.profile, session.verificationEmailSent);
    }
    return "active";
  }, [draftGeneration, setUser]);

  const checkAccount = useCallback(async (action: AccountAction) => {
    if (activeCheck.current) return;
    // An earlier page's read must not replace the owner being verified here.
    authRevision.current++;
    setLoading(false);
    const check = { posting: false };
    activeCheck.current = check;
    const submit = action === "start" || action === "retry";
    setNotice(submit ? "pending" : action === "restore" ? "restoring" : "checking");

    // Recheck before acting on an older warning. Another tab may have
    // switched accounts since the first attempt.
    let result = action === "start" ? "active" : await verifyAccount(check);
    if (activeCheck.current !== check) return;
    if (submit && result === "active") {
      void rememberSignOut(draftGeneration, activeUserId.current);
      let confirmed = false;
      check.posting = true;
      try {
        const response = await fetch("/api/auth/logout", { method: "POST", signal: AbortSignal.timeout(15_000) });
        confirmed = response.ok && (await response.json())?.success === true;
      } catch { /* The response may have been lost after sign-out. */ }
      check.posting = false;
      if (!confirmed && suspended.current) {
        // Wait for the return to this tab before checking a lost receipt.
        activeCheck.current = null;
        setNotice("unknown");
        return;
      }
      result = confirmed ? "ended" : await verifyAccount(check);
      if (activeCheck.current !== check) return;
    }

    if (result === "ended") {
      flushSync(() => setRetired(true));
      forgetPendingSignOut(draftGeneration);
      const current = publishChatLogout(draftGeneration);
      clearQuestionDrafts(current);
      clearJournalDrafts(current);
      queryClient.clear();
      window.location.replace(action === "restore" && isAnswersVisit() ? answersLoginPath : "/");
      return;
    }
    activeCheck.current = null;
    if (result === "changed") {
      // Remove the old account and never retry its request on the new one.
      flushSync(() => setNotice("changed"));
      queryClient.clear();
    } else if (result === "unknown") {
      setNotice(action === "restore" ? "offline" : "unknown");
    } else if (action === "stay" || action === "restore") {
      forgetPendingSignOut(draftGeneration);
      setNotice(null);
    } else {
      setNotice("active");
    }
  }, [draftGeneration, queryClient, verifyAccount]);

  const restoreAccount = useEffectEvent(() => {
    if (notice === "changed") return;
    if (notice === "offline" || notice === "restoring") void checkAccount("restore");
    else if (notice || pendingOwner(draftGeneration) !== null) void checkAccount("check");
    else if (window.location.pathname === "/profile") {
      if (activeUserId.current) void checkAccount("restore");
      else if (loading) void refresh(); // Supersede a delayed first lookup.
    }
  });

  // Client navigation keeps the provider and query cache alive and never
  // fires pageshow. Mask the first render, including the shared header.
  useLayoutEffect(() => {
    if (pathname === previousPath) return;
    // A delayed read must never authorize another visit. An actual sign-out
    // still needs to finish, even when the user has pressed Back.
    const interrupted = activeCheck.current?.posting === false;
    if (interrupted) activeCheck.current = null;
    let current = true;
    queueMicrotask(() => {
      if (!current) return;
      setPreviousPath(pathname);
      if (pathname === "/profile") restoreAccount();
      else if (notice === "restoring" || notice === "offline") setNotice(null);
      else if (interrupted) setNotice("unknown");
    });
    return () => { current = false; };
  }, [pathname, previousPath, notice]);

  useLayoutEffect(() => {
    if (away || notice) return;
    const field = previousFocus.current;
    previousFocus.current = null;
    if (field?.isConnected && document.activeElement === document.body) field.focus();
  }, [away, notice]);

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
      queryClient.clear();
      window.location.reload();
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === chatLogoutKey) check();
    };
    // A return can fire pageshow, visibilitychange and focus. Check only
    // once, before exposing the document again.
    const suspend = () => {
      suspended.current = true;
      if (!activeCheck.current?.posting) activeCheck.current = null;
    };
    const resume = () => {
      if (!suspended.current || document.hidden) return;
      suspended.current = false;
      if (currentChatLogout() !== draftGeneration) check();
      else flushSync(() => {
        setAway(false);
        restoreAccount();
      });
      document.body.hidden = false;
    };
    const onHide = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      document.body.hidden = true;
      suspend();
    };
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) resume();
    };
    // Two windows can stay visible while focus moves between them.
    const onBlur = () => {
      if (window.location.pathname !== "/profile" && !activeCheck.current) return;
      if (!suspended.current && document.activeElement instanceof HTMLElement) {
        previousFocus.current = document.activeElement;
      }
      suspend();
      flushSync(() => setAway(true));
    };
    const onFocus = () => suspended.current ? resume() : check();
    const onVisibility = () => document.hidden ? onBlur() : resume();
    let channel: BroadcastChannel | undefined;
    try {
      channel = new window.BroadcastChannel(chatLogoutKey);
      channel.onmessage = check;
    } catch { /* Storage and focus listeners still apply. */ }
    window.addEventListener("storage", onStorage);
    window.addEventListener("pagehide", onHide);
    window.addEventListener("pageshow", onShow);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    return () => {
      channel?.close();
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("pageshow", onShow);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
    };
  }, [draftGeneration, queryClient, retired]);

  useEffect(() => {
    // Let a synchronous unmount or Strict Mode replay cancel this check.
    let mounted = true;
    queueMicrotask(() => {
      if (!mounted) return;
      setInitializing(false);
      // A Profile link opened in a background tab never received blur.
      // Start its first lookup when the tab becomes visible.
      if (document.hidden && window.location.pathname === "/profile") {
        suspended.current = true;
        return;
      }
      if (pendingOwner(draftGeneration) === null) void refresh();
      else void checkAccount("check");
    });
    return () => { mounted = false; };
  }, [draftGeneration, checkAccount, refresh]);

  const logout = useCallback(() => checkAccount("start"), [checkAccount]);

  const value = useMemo(
    () => ({
      ...identity, displayName: identity.profile?.displayName || identity.user?.name || "",
      loading, initializing, draftGeneration, refresh, setUser, updateProfile, updateCredentials, logout,
    }),
    [identity, loading, initializing, draftGeneration, refresh, setUser, updateProfile, updateCredentials, logout],
  );

  if (retired) return null;
  return (
    <AuthContext.Provider value={value}>
      {away && !notice && (
        <main className="mx-auto max-w-md px-5 py-12 text-center">
          <p role="status">Profile hidden. Return to this window to check your account.</p>
        </main>
      )}
      {notice && (
        <main className="mx-auto max-w-md space-y-4 px-5 py-12 text-center">
          {notice === "changed" ? (
            <>
              <p id="account-warning" role="alert" className="font-medium">
                The account may have changed. Check the current profile before signing out.
              </p>
              <Button autoFocus className="min-h-11" aria-describedby="account-warning" onClick={() => {
                forgetPendingSignOut(draftGeneration);
                // Replacing the current fragment would keep the old document.
                if (isAnswersVisit()) window.location.reload();
                else window.location.replace("/profile");
              }}>Open current profile</Button>
            </>
          ) : notice === "active" || notice === "unknown" || notice === "offline" ? (
            <>
              <p id="account-warning" role="alert" className="font-medium">
                {notice === "active" ? "You’re still signed in. Please try again."
                  : notice === "offline" ? "We couldn’t check your account. Check your connection, then try again."
                  : "We couldn’t confirm sign-out. Check your connection before leaving this device."}
              </p>
              <div className="flex flex-wrap justify-center gap-2">
                <Button autoFocus className="min-h-11" aria-describedby="account-warning"
                  onClick={() => void checkAccount(notice === "active" ? "retry" : notice === "offline" ? "restore" : "check")}>
                  {notice === "active" ? "Retry sign-out" : "Check again"}
                </Button>
                {notice === "active" && (
                  <Button variant="outline" className="min-h-11" onClick={() => void checkAccount("stay")}>Stay signed in</Button>
                )}
              </div>
            </>
          ) : (
            <p role="status">{notice === "pending" ? "Signing out…" : notice === "restoring" ? "Checking your account…" : "Checking sign-out…"}</p>
          )}
        </main>
      )}
      {notice !== "changed" && (
        <Activity mode={notice || enteringProfile || away ? "hidden" : "visible"}>{children}</Activity>
      )}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
