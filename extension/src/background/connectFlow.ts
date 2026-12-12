import { ApiError, type ApiClient } from "../api/client";
import { errorText, logger } from "../logger";
import type { ConnectResultBroadcast, ConnectStartResponse, ConnectionState } from "../messages";
import {
  CONNECT_CODE_PARAM,
  CONNECT_CODE_PATTERN,
  CONNECT_DEVICE_PARAM,
  CONNECT_DONE_PATH,
  CONNECT_EXPIRED_MESSAGE,
  CONNECT_FALLBACK_TOKEN_NAME,
  CONNECT_PAGE_PATH,
  CONNECT_PENDING_KEY,
  CONNECT_PENDING_TTL_MS,
  CONNECT_RATE_LIMITED_MESSAGE,
  DEVICE_NAME_FALLBACK_PLATFORM,
  DEVICE_NAME_MAX_LENGTH,
  DEVICE_NAME_PREFIX,
  HTTP_STATUS_BAD_REQUEST,
  HTTP_STATUS_TOO_MANY_REQUESTS,
} from "../settings";
import type { Storage } from "../storage";
import { validateBackendUrl } from "../url";

// The worker is stopped between events, so the open dashboard tab is remembered in chrome.storage.
export type PendingConnect = {
  tabId: number;
  origin: string;
  startedAt: number;
  deviceName: string;
};

export type PendingStore = {
  get(): Promise<PendingConnect | null>;
  set(pending: PendingConnect): Promise<void>;
  clear(): Promise<void>;
};

export type ConnectStartDeps = {
  storage: Storage;
  pending: PendingStore;
  hasHostPermission: (pattern: string) => Promise<boolean>;
  openTab: (url: string) => Promise<number | undefined>;
  deviceName: () => string;
  now: () => number;
};

export type ConnectTabDeps = {
  storage: Storage;
  api: ApiClient;
  pending: PendingStore;
  closeTab: (tabId: number) => Promise<void>;
  broadcast: (result: ConnectResultBroadcast) => void;
  now: () => number;
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

function isPendingConnect(value: unknown): value is PendingConnect {
  return (
    isObject(value) &&
    typeof value.tabId === "number" &&
    typeof value.origin === "string" &&
    typeof value.startedAt === "number" &&
    typeof value.deviceName === "string"
  );
}

// session storage keeps the pending flow out of the profile on disk; local is the fallback.
export function createPendingStore(
  area: chrome.storage.StorageArea = chrome.storage.session ?? chrome.storage.local,
): PendingStore {
  return {
    async get() {
      const stored = await area.get(CONNECT_PENDING_KEY);
      const value: unknown = stored[CONNECT_PENDING_KEY];
      return isPendingConnect(value) ? value : null;
    },
    async set(pending) {
      await area.set({ [CONNECT_PENDING_KEY]: pending });
    },
    async clear() {
      await area.remove(CONNECT_PENDING_KEY);
    },
  };
}

type NavigatorWithBrands = Navigator & { userAgentData?: { platform?: string } };

export function buildDeviceName(nav: NavigatorWithBrands = navigator): string {
  const platform = (nav.userAgentData?.platform || nav.platform || "").trim();
  const name = `${DEVICE_NAME_PREFIX} ${platform === "" ? DEVICE_NAME_FALLBACK_PLATFORM : platform}`;
  return name.slice(0, DEVICE_NAME_MAX_LENGTH);
}

export async function startDashboardConnect(deps: ConnectStartDeps): Promise<ConnectStartResponse> {
  const config = await deps.storage.load();
  if (config.backendUrl === null) {
    return { type: "CONNECT_FAILED", kind: "no_url", message: "Save the backend URL first." };
  }
  const url = validateBackendUrl(config.backendUrl);
  if (!url.ok) {
    return { type: "CONNECT_FAILED", kind: "invalid_url", message: url.reason };
  }
  if (!(await deps.hasHostPermission(url.permissionPattern))) {
    return {
      type: "CONNECT_FAILED",
      kind: "permission",
      message: "Allow access to the backend when Chrome asks, then try again.",
    };
  }
  const deviceName = deps.deviceName().slice(0, DEVICE_NAME_MAX_LENGTH);
  const target = new URL(CONNECT_PAGE_PATH, url.origin);
  target.searchParams.set(CONNECT_DEVICE_PARAM, deviceName);
  const tabId = await deps.openTab(target.toString());
  if (tabId === undefined) {
    return { type: "CONNECT_FAILED", kind: "open_failed", message: "Chrome would not open the dashboard." };
  }
  await deps.pending.set({ tabId, origin: url.origin, startedAt: deps.now(), deviceName });
  return { type: "CONNECT_STARTED" };
}

// Returns the code only for the exact approval-done URL on the pending origin.
export function extractConnectCode(rawUrl: string, origin: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.origin !== origin || parsed.pathname !== CONNECT_DONE_PATH) {
    return null;
  }
  const code = parsed.searchParams.get(CONNECT_CODE_PARAM);
  return code !== null && CONNECT_CODE_PATTERN.test(code) ? code : null;
}

const failed = (kind: "invalid_token" | "unknown", message: string): ConnectionState => ({
  status: "error",
  kind,
  message,
});

function stateFromExchangeError(error: unknown): ConnectionState {
  if (error instanceof ApiError) {
    if (error.kind === "network") {
      return { status: "error", kind: "unreachable", message: error.message };
    }
    if (error.status === HTTP_STATUS_BAD_REQUEST) {
      return failed("invalid_token", CONNECT_EXPIRED_MESSAGE);
    }
    if (error.status === HTTP_STATUS_TOO_MANY_REQUESTS) {
      return failed("unknown", CONNECT_RATE_LIMITED_MESSAGE);
    }
  }
  logger.error(`Connect exchange failed: ${errorText(error)}`);
  return failed("unknown", "Could not finish connecting. Try Connect again.");
}

// Guards against the SPA firing several updates for the same done URL; losing it on a worker restart is harmless.
const claimed = new Set<number>();

export async function handleConnectTabUpdate(
  deps: ConnectTabDeps,
  tabId: number,
  url: string | undefined,
): Promise<void> {
  if (url === undefined || claimed.has(tabId)) {
    return;
  }
  const pending = await deps.pending.get();
  if (pending === null || pending.tabId !== tabId) {
    return;
  }
  if (deps.now() - pending.startedAt > CONNECT_PENDING_TTL_MS) {
    await deps.pending.clear();
    return;
  }
  const code = extractConnectCode(url, pending.origin);
  if (code === null) {
    return;
  }
  claimed.add(tabId);
  try {
    await finishExchange(deps, pending, code);
  } finally {
    claimed.delete(tabId);
  }
}

async function finishExchange(deps: ConnectTabDeps, pending: PendingConnect, code: string): Promise<void> {
  await deps.pending.clear();
  const config = await deps.storage.load();
  // The user may have saved another backend while approving; never send the code there.
  if (config.backendUrl !== pending.origin) {
    return;
  }
  let state: ConnectionState;
  try {
    const exchange = await deps.api.exchangeConnectCode(pending.origin, code);
    await deps.storage.saveConnection(pending.origin, exchange.token);
    state = {
      status: "connected",
      email: exchange.user.email,
      tokenName: pending.deviceName || CONNECT_FALLBACK_TOKEN_NAME,
    };
  } catch (error) {
    deps.broadcast({ type: "CONNECT_RESULT", state: stateFromExchangeError(error) });
    await closeQuietly(deps, pending.tabId);
    return;
  }
  await closeQuietly(deps, pending.tabId);
  deps.broadcast({ type: "CONNECT_RESULT", state });
}

async function closeQuietly(deps: ConnectTabDeps, tabId: number): Promise<void> {
  try {
    await deps.closeTab(tabId);
  } catch (error) {
    logger.warn(`Could not close the dashboard tab: ${errorText(error)}`);
  }
}

export async function handleConnectTabRemoved(deps: ConnectTabDeps, tabId: number): Promise<void> {
  const pending = await deps.pending.get();
  if (pending === null || pending.tabId !== tabId) {
    return;
  }
  await deps.pending.clear();
  deps.broadcast({ type: "CONNECT_RESULT", state: null });
}
