// Only an explicit sign-in from the share screen writes this same-tab intent.
// Authentication URLs can then use a fixed return destination, even across OAuth.
const storageKey = "parrot.shareContinuation";
const maxAge = 30 * 60 * 1000;
export const shareAuthQuery = "?continue=share";
export const sharePath = "/share/conversation";
export const resumeSharePath = `${sharePath}?continue=1`;

export function isShareToken(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
}

export function saveShareContinuation(token: string) {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify({ token, expiresAt: Date.now() + maxAge }));
    return true;
  } catch {
    return false;
  }
}

export function clearShareContinuation() {
  try {
    sessionStorage.removeItem(storageKey);
  } catch { /* Storage may be disabled. */ }
}

export function pendingShareToken(): string | null {
  try {
    const item = sessionStorage.getItem(storageKey);
    if (item) {
      const { token, expiresAt } = JSON.parse(item);
      if (isShareToken(token) && Number.isFinite(expiresAt) && expiresAt > Date.now()) return token;
      clearShareContinuation();
    }
  } catch { /* No usable intent. */ }
  return null;
}
