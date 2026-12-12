// The only place with extension-wide constants. Build-time config would also be read here.
export const STORAGE_KEYS = {
  backendUrl: "backendUrl",
  token: "token",
  needsReconnect: "needsReconnect",
} as const;

export const REQUEST_TIMEOUT_MS = 10_000;

// The dashboard origin serves the backend under this prefix (docs/API.md base URL).
export const API_BASE_PATH = "/api";

export const API_PATHS = {
  me: `${API_BASE_PATH}/extension/me`,
} as const;

export const BEARER_SCHEME = "Bearer";

export const LOG_PREFIX = "[autofill-agent]";

// Shown in the options form as an example only; nothing connects to it by default.
export const BACKEND_URL_PLACEHOLDER = "http://localhost:8080";
export const MASKED_TOKEN_PLACEHOLDER = "•••••••• (saved)";
