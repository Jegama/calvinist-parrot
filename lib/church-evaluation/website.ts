export type ChurchCheck =
  | { exists: true; churchId: string }
  | { exists: false; pending: true; operationId: string; receipt?: string }
  | { exists: false; pending?: false };

export type ChurchWebsite = { url: string; domain: string };

// Keep the URL for the evaluation. Both forms and the server share a domain key.
export function normalizeChurchWebsite(input: string): ChurchWebsite | null {
  const value = input.trim();
  if (!value || /^[/?#\\]/.test(value)) return null;
  try {
    const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(value) && !/^[^/:?#]+:\d+(?:[/?#]|$)/.test(value);
    const url = new URL(hasScheme ? value : `https://${value}`);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
    const domain = url.hostname.replace(/\.+$/, "").replace(/^www\./, "");
    return domain ? { url: url.toString(), domain } : null;
  } catch {
    return null;
  }
}
