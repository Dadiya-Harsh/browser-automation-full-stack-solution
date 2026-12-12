export const DEFAULT_DEVICE_NAME = "Chrome extension";
export const MAX_DEVICE_NAME_LENGTH = 100;

export function parseDeviceName(raw: string | null): string {
  const trimmed = (raw ?? "").trim().slice(0, MAX_DEVICE_NAME_LENGTH).trim();
  return trimmed || DEFAULT_DEVICE_NAME;
}

// The redirect comes from the API, but only same-origin paths are followed so a
// bad response can never send the signed-in user to another site.
export function isSafeRedirect(url: string): boolean {
  return url.startsWith("/") && !url.startsWith("//") && !url.includes("\\");
}
