const rawBaseUrl = import.meta.env.VITE_API_BASE_URL;

function normalizeBaseUrl(value: unknown): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    return "/api";
  }
  const trimmed = value.trim().replace(/\/+$/, "");
  return trimmed.length > 0 ? trimmed : "/api";
}

export const config = {
  apiBaseUrl: normalizeBaseUrl(rawBaseUrl),
} as const;
