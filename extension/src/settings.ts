// The only place with extension-wide constants. Build-time config would also be read here.
export const STORAGE_KEYS = {
  backendUrl: "backendUrl",
  token: "token",
  needsReconnect: "needsReconnect",
} as const;

export const REQUEST_TIMEOUT_MS = 10_000;
export const AI_REQUEST_TIMEOUT_MS = 45_000;

// The dashboard origin serves the backend under this prefix (docs/API.md base URL).
export const API_BASE_PATH = "/api";

export const API_PATHS = {
  me: `${API_BASE_PATH}/extension/me`,
  profiles: `${API_BASE_PATH}/extension/profiles`,
  documents: `${API_BASE_PATH}/extension/documents`,
  map: `${API_BASE_PATH}/extension/map`,
  connectExchange: `${API_BASE_PATH}/extension/connect/exchange`,
  mappings: `${API_BASE_PATH}/extension/mappings`,
  documentFile: (id: string) => `${API_BASE_PATH}/extension/documents/${encodeURIComponent(id)}/file`,
} as const;

export const BLOCKED_TAB_PROTOCOLS = [
  "chrome:",
  "chrome-extension:",
  "about:",
  "edge:",
  "devtools:",
  "view-source:",
] as const;

export const CHROME_WEBSTORE_HOSTS = [
  "chromewebstore.google.com",
] as const;

export const FILE_ENCODING_CHUNK_SIZE = 8192;

export const BEARER_SCHEME = "Bearer";

export const LOG_PREFIX = "[autofill-agent]";

// Shown in the options form as an example only; nothing connects to it by default.
export const BACKEND_URL_PLACEHOLDER = "http://localhost:8080";
export const MASKED_TOKEN_PLACEHOLDER = "•••••••• (saved)";

// One-time-code connect flow (docs/API.md endpoints 53 and 54).
export const CONNECT_PENDING_KEY = "connectPending";
export const CONNECT_PAGE_PATH = "/connect-extension";
export const CONNECT_DONE_PATH = "/connect-extension/done";
export const CONNECT_DEVICE_PARAM = "device";
export const CONNECT_CODE_PARAM = "code";
export const CONNECT_CODE_PATTERN = /^cx_[A-Za-z0-9_-]+$/;
// The code itself lives 60 seconds; the user may take longer to read and click Allow.
export const CONNECT_PENDING_TTL_MS = 5 * 60 * 1000;
export const DEVICE_NAME_MAX_LENGTH = 100;
export const DEVICE_NAME_PREFIX = "Chrome on";
export const DEVICE_NAME_FALLBACK_PLATFORM = "this device";
export const HTTP_STATUS_BAD_REQUEST = 400;
export const HTTP_STATUS_TOO_MANY_REQUESTS = 429;
export const CONNECT_EXPIRED_MESSAGE = "That approval expired. Try Connect again.";
export const CONNECT_RATE_LIMITED_MESSAGE = "Too many attempts. Wait a minute and try again.";
export const CONNECT_FALLBACK_TOKEN_NAME = "Chrome extension";
