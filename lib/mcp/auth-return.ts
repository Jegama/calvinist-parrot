import { clearShareContinuation, pendingShareToken, resumeSharePath, shareAuthQuery } from "@/lib/share-continuation";

export const consentPath = "/auth/mcp/consent";
const returnKey = "parrot.mcpConsentQuery";

export function authFormHref(page: "/login" | "/register" | "/forgot-password", query: string | null, shareReturn = false) {
  if (query) return `${page}?${new URLSearchParams({ mcpConsent: query })}`;
  return shareReturn ? page + shareAuthQuery : page;
}

// Keep a same-tab copy across Google sign-in and password recovery.
export function rememberAuthReturn(query: string | null, shareReturn: boolean) {
  if (!shareReturn || query) clearShareContinuation();
  if (shareReturn && !query && pendingShareToken()) {
    try { sessionStorage.removeItem(returnKey); } catch { /* Storage may be disabled. */ }
  }
  if (query) {
    try {
      sessionStorage.setItem(returnKey, `?${query}`);
    } catch {
      // Password sign-in can still use the query in the link.
    }
  }
}

export function afterLoginPath(query?: string | null) {
  let search = query ? `?${query}` : null;
  try {
    search ??= sessionStorage.getItem(returnKey);
    sessionStorage.removeItem(returnKey);
  } catch {
    // Storage can be disabled in the browser.
  }
  if (search?.startsWith("?")) return consentPath + search;
  return pendingShareToken() ? resumeSharePath : "/";
}
