import { clearShareContinuation, pendingShareToken, resumeSharePath, shareAuthQuery } from "@/lib/share-continuation";

export const consentPath = "/auth/mcp/consent";
export const answersPath = "/profile#previous-questions";
export const answersLoginPath = authFormHref("/login", null, "answers");
const returnKey = "parrot.mcpConsentQuery";
export type AuthContinuation = "answers" | "share" | null;

export function isAnswersVisit() {
  return typeof window !== "undefined" && window.location.pathname + window.location.hash === answersPath;
}

export function pendingAuthContinuation(): AuthContinuation {
  if (pendingShareToken()) return "share";
  try {
    return sessionStorage.getItem(returnKey) === answersPath ? "answers" : null;
  } catch { return null; }
}

export function authContinuation(value?: string | null, oauth = false): AuthContinuation {
  if (value === "answers" || value === "share") return value;
  return oauth ? pendingAuthContinuation() : null;
}

export function authFormHref(page: "/login" | "/register" | "/forgot-password", query: string | null, continuation: AuthContinuation = null) {
  if (query) return `${page}?${new URLSearchParams({ mcpConsent: query })}`;
  if (continuation === "answers") return page + "?continue=answers";
  return continuation === "share" ? page + shareAuthQuery : page;
}

// Keep a same-tab copy across Google sign-in and password recovery.
export function rememberAuthReturn(query: string | null, continuation: AuthContinuation) {
  if (continuation !== "share" || query) clearShareContinuation();
  try {
    if (query) sessionStorage.setItem(returnKey, `?${query}`);
    else if (continuation === "answers") sessionStorage.setItem(returnKey, answersPath);
    else if ((continuation === "share" && pendingShareToken()) || sessionStorage.getItem(returnKey) === answersPath) {
      sessionStorage.removeItem(returnKey);
    }
  } catch {
    // Password sign-in can still use the query in the link.
  }
}

export function afterLoginPath(query?: string | null, continuation: AuthContinuation = null) {
  let search = query ? `?${query}` : continuation === "answers" ? answersPath : null;
  try {
    search ??= sessionStorage.getItem(returnKey);
    sessionStorage.removeItem(returnKey);
  } catch {
    // Storage can be disabled in the browser.
  }
  if (search?.startsWith("?")) return consentPath + search;
  if (search === answersPath) return answersPath;
  return pendingShareToken() ? resumeSharePath : "/";
}
