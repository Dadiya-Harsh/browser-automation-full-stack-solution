import { ApiError, type ApiClient } from "../api/client";
import { errorText, logger } from "../logger";
import type {
  ConnectionState,
  ErrorKind,
  Message,
  MessageResponse,
  OpenPanelResponse,
  StateResponse,
} from "../messages";
import type { Storage } from "../storage";
import { validateBackendUrl } from "../url";

export type HandlerDeps = {
  storage: Storage;
  api: ApiClient;
  hasHostPermission: (pattern: string) => Promise<boolean>;
  openPanel: (windowId: number) => Promise<void>;
};

const stateResponse = (state: ConnectionState, backendUrl: string | null): StateResponse => ({
  type: "STATE",
  state,
  backendUrl,
});

const errorState = (kind: ErrorKind, message: string): ConnectionState => ({
  status: "error",
  kind,
  message,
});

function stateFromApiError(error: unknown): ConnectionState {
  if (error instanceof ApiError) {
    const kind = error.kind === "network" ? "unreachable" : "unknown";
    return errorState(kind, error.message);
  }
  logger.error(`Unexpected failure: ${errorText(error)}`);
  return errorState("unknown", "Something went wrong. Try again.");
}

async function connect(
  deps: HandlerDeps,
  message: Extract<Message, { type: "CONNECT" }>,
): Promise<StateResponse> {
  const url = validateBackendUrl(message.backendUrl);
  if (!url.ok) {
    return stateResponse(errorState("invalid_url", url.reason), null);
  }
  const token = message.token.trim();
  if (token === "") {
    return stateResponse(errorState("invalid_token", "Paste an access token."), url.origin);
  }
  if (!(await deps.hasHostPermission(url.permissionPattern))) {
    return stateResponse(
      errorState("permission", "Allow access to the backend when Chrome asks, then try again."),
      url.origin,
    );
  }
  try {
    const me = await deps.api.getMe(url.origin, token);
    await deps.storage.saveConnection(url.origin, token);
    return stateResponse(
      { status: "connected", email: me.user.email, tokenName: me.token.name },
      url.origin,
    );
  } catch (error) {
    if (error instanceof ApiError && error.kind === "unauthorized") {
      return stateResponse(errorState("invalid_token", "That token was not accepted."), url.origin);
    }
    return stateResponse(stateFromApiError(error), url.origin);
  }
}

async function status(deps: HandlerDeps): Promise<StateResponse> {
  const config = await deps.storage.load();
  if (config.backendUrl === null || config.token === null) {
    const state: ConnectionState = config.needsReconnect
      ? { status: "reconnect" }
      : { status: "disconnected" };
    return stateResponse(state, config.backendUrl);
  }
  try {
    const me = await deps.api.getMe(config.backendUrl, config.token);
    return stateResponse(
      { status: "connected", email: me.user.email, tokenName: me.token.name },
      config.backendUrl,
    );
  } catch (error) {
    if (error instanceof ApiError && error.kind === "unauthorized") {
      await deps.storage.clearToken(true);
      return stateResponse({ status: "reconnect" }, config.backendUrl);
    }
    return stateResponse(stateFromApiError(error), config.backendUrl);
  }
}

async function disconnect(deps: HandlerDeps): Promise<StateResponse> {
  await deps.storage.clearToken(false);
  const config = await deps.storage.load();
  return stateResponse({ status: "disconnected" }, config.backendUrl);
}

async function openPanel(deps: HandlerDeps, windowId: number): Promise<OpenPanelResponse> {
  try {
    await deps.openPanel(windowId);
    return { type: "OPENED" };
  } catch (error) {
    logger.error(`Could not open the side panel: ${errorText(error)}`);
    return { type: "OPEN_FAILED", message: "Chrome would not open the side panel." };
  }
}

export async function handleMessage(message: Message, deps: HandlerDeps): Promise<MessageResponse> {
  switch (message.type) {
    case "CONNECT":
      return connect(deps, message);
    case "DISCONNECT":
      return disconnect(deps);
    case "GET_STATUS":
      return status(deps);
    case "OPEN_PANEL":
      return openPanel(deps, message.windowId);
    default: {
      const unreachable: never = message;
      throw new Error(`Unhandled message: ${JSON.stringify(unreachable)}`);
    }
  }
}
