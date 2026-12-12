export type BackendUrlResult =
  | { ok: true; origin: string; permissionPattern: string }
  | { ok: false; reason: string };

const ALLOWED_PROTOCOLS = ["http:", "https:"];
const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

export const INSECURE_URL_MESSAGE =
  "Use https:// for this backend. Plain http:// is only allowed for localhost.";

// The Bearer token must never travel unencrypted to a remote host.
export function isSecureBackendUrl(url: URL): boolean {
  return url.protocol === "https:" || LOOPBACK_HOSTS.includes(url.hostname);
}

export function sitePermissionPattern(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (!ALLOWED_PROTOCOLS.includes(parsed.protocol)) {
      return null;
    }
    return `${parsed.origin}/*`;
  } catch {
    return null;
  }
}

export function validateBackendUrl(raw: string): BackendUrlResult {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return { ok: false, reason: "Enter the backend URL." };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: "That is not a valid URL. Include http:// or https://." };
  }
  if (!ALLOWED_PROTOCOLS.includes(parsed.protocol)) {
    return { ok: false, reason: "The URL must start with http:// or https://." };
  }
  if (!isSecureBackendUrl(parsed)) {
    return { ok: false, reason: INSECURE_URL_MESSAGE };
  }
  return { ok: true, origin: parsed.origin, permissionPattern: `${parsed.origin}/*` };
}
