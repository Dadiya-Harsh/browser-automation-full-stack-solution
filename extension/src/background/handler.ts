import { ApiError, type ApiClient } from "../api/client";
import { errorText, logger } from "../logger";
import type {
  AckResponse,
  ActiveTabResponse,
  ConnectionState,
  ErrorKind,
  FillFieldTargetInput,
  FillResponse,
  FillSummary,
  Message,
  MessageResponse,
  OpenPanelResponse,
  ScanAndMapResponse,
  SourcesResponse,
  StateResponse,
} from "../messages";
import type { Storage } from "../storage";
import type {
  FilePayload,
  FileRefValue,
  FillItemResult,
  FillTarget,
  MappedFieldValue,
  OverlayReviewItem,
} from "../types/forms";
import { validateBackendUrl } from "../url";
import { startDashboardConnect, type ConnectStartDeps } from "./connectFlow";
import { RESTRICTED_PAGE_REASON, type ActiveTabInfo, type TabBridge } from "./tabBridge";

export type HandlerDeps = {
  storage: Storage;
  api: ApiClient;
  tabBridge: TabBridge;
  hasHostPermission: (pattern: string) => Promise<boolean>;
  openPanel: (windowId: number) => Promise<void>;
  connect: ConnectStartDeps;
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

function isFileRefValue(value: MappedFieldValue): value is FileRefValue {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as Partial<FileRefValue>).documentId === "string" &&
    typeof (value as Partial<FileRefValue>).filename === "string"
  );
}

function valuesEqual(a: MappedFieldValue, b: MappedFieldValue): boolean {
  if (a === b) {
    return true;
  }
  if (isFileRefValue(a) && isFileRefValue(b)) {
    return a.documentId === b.documentId && a.filename === b.filename;
  }
  return false;
}

function sameOrigin(a: string, b: string): boolean {
  try {
    const urlA = new URL(a);
    const urlB = new URL(b);
    if (urlA.protocol !== urlB.protocol) {
      return false;
    }
    if (urlA.protocol === "file:") {
      return urlA.pathname === urlB.pathname;
    }
    return urlA.origin === urlB.origin;
  } catch {
    return a === b;
  }
}

function matchesExpectedTab(
  tab: ActiveTabInfo,
  expectedTabId: number,
  expectedUrl: string,
): boolean {
  return (
    tab.allowed &&
    tab.id === expectedTabId &&
    tab.url !== null &&
    sameOrigin(tab.url, expectedUrl)
  );
}
function isRestrictedScriptError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  const msg = error.message.toLowerCase();
  return (
    msg.includes("cannot access") ||
    msg.includes("extensions gallery") ||
    msg.includes("chrome://") ||
    msg.includes("edge://") ||
    msg.includes("cannot be scripted")
  );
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

// A token only ever goes to the backend it was issued for, so a new origin drops it.
async function saveBackendUrl(
  deps: HandlerDeps,
  message: Extract<Message, { type: "SAVE_BACKEND_URL" }>,
): Promise<StateResponse> {
  const url = validateBackendUrl(message.backendUrl);
  if (!url.ok) {
    return stateResponse(errorState("invalid_url", url.reason), null);
  }
  const config = await deps.storage.load();
  if (config.backendUrl !== url.origin) {
    await deps.storage.clearToken(false);
  }
  await deps.storage.saveBackendUrl(url.origin);
  return status(deps);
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

async function getActiveTab(deps: HandlerDeps): Promise<ActiveTabResponse> {
  const tab = await deps.tabBridge.getActiveTab();
  return {
    type: "ACTIVE_TAB",
    url: tab.url,
    title: tab.title,
    allowed: tab.allowed,
    ...(tab.reason !== undefined ? { reason: tab.reason } : {}),
  };
}

async function getSources(deps: HandlerDeps): Promise<SourcesResponse> {
  const config = await deps.storage.load();
  if (config.backendUrl === null || config.token === null) {
    return {
      type: "SOURCES_ERROR",
      kind: config.needsReconnect ? "reconnect" : "disconnected",
      message: config.needsReconnect
        ? "Your access token was revoked or timed out."
        : "Not connected to the backend.",
    };
  }
  try {
    const [profiles, documents] = await Promise.all([
      deps.api.getProfiles(config.backendUrl, config.token),
      deps.api.getDocuments(config.backendUrl, config.token),
    ]);
    return { type: "SOURCES", profiles, documents };
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.kind === "unauthorized") {
        await deps.storage.clearToken(true);
        return { type: "SOURCES_ERROR", kind: "reconnect", message: "Session expired." };
      }
      if (error.kind === "network") {
        return { type: "SOURCES_ERROR", kind: "unreachable", message: error.message };
      }
      return { type: "SOURCES_ERROR", kind: "http", message: error.message };
    }
    logger.error(`Loading sources failed: ${errorText(error)}`);
    return { type: "SOURCES_ERROR", kind: "unknown", message: "Could not load profiles." };
  }
}

async function scanAndMap(
  deps: HandlerDeps,
  message: Extract<Message, { type: "SCAN_AND_MAP" }>,
): Promise<ScanAndMapResponse> {
  const config = await deps.storage.load();
  if (config.backendUrl === null || config.token === null) {
    return {
      type: "SCAN_ERROR",
      kind: config.needsReconnect ? "reconnect" : "disconnected",
      message: config.needsReconnect ? "Session expired." : "Not connected to the backend.",
    };
  }
  const tab = await deps.tabBridge.getActiveTab();
  if (!tab.allowed || tab.id === null) {
    return {
      type: "SCAN_ERROR",
      kind: "restricted",
      message: tab.reason ?? RESTRICTED_PAGE_REASON,
    };
  }
  let scanRes;
  try {
    await deps.tabBridge.injectContentScript(tab.id);
    scanRes = await deps.tabBridge.sendToTab(tab.id, { type: "CONTENT_SCAN" });
  } catch (error) {
    if (isRestrictedScriptError(error)) {
      return { type: "SCAN_ERROR", kind: "restricted", message: RESTRICTED_PAGE_REASON };
    }
    logger.error(`Page scan failed: ${errorText(error)}`);
    return {
      type: "SCAN_ERROR",
      kind: "scan_failed",
      message: "Could not read fields from this page. Try reloading the tab.",
    };
  }
  if (!scanRes.ok || !("scan" in scanRes)) {
    return {
      type: "SCAN_ERROR",
      kind: "scan_failed",
      message: scanRes.ok ? "Unexpected scan response." : scanRes.error,
    };
  }
  const { scan } = scanRes;
  if (scan.fields.length === 0) {
    return { type: "SCAN_NO_FORM", page: scan.page };
  }
  try {
    const map = await deps.api.mapForm(config.backendUrl, config.token, {
      profileId: message.sourceType === "profile" ? message.sourceId : null,
      documentId: message.sourceType === "document" ? message.sourceId : null,
      page: scan.page,
      fields: scan.fields,
    });
    const mappedById = new Map(map.fields.map((field) => [field.fieldId, field]));
    const overlayItems: OverlayReviewItem[] = scan.fields.map((field, index) => {
      const mapped = mappedById.get(field.fieldId);
      const included = mapped !== undefined && mapped.value !== null && mapped.confidence !== "none";
      return { fieldId: field.fieldId, index: index + 1, included };
    });
    try {
      await deps.tabBridge.sendToTab(tab.id, {
        type: "CONTENT_SHOW_REVIEW_OVERLAYS",
        items: overlayItems,
        hoveredFieldId: null,
      });
    } catch (error) {
      logger.warn(`Could not show review overlays: ${errorText(error)}`);
    }
    return { type: "SCAN_RESULT", tabId: tab.id, scan, map };
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.kind === "unauthorized") {
        await deps.storage.clearToken(true);
        return { type: "SCAN_ERROR", kind: "reconnect", message: "Session expired." };
      }
      if (error.kind === "network") {
        return { type: "SCAN_ERROR", kind: "unreachable", message: error.message };
      }
      return { type: "SCAN_ERROR", kind: "api", status: error.status, message: error.message };
    }
    logger.error(`Form mapping failed: ${errorText(error)}`);
    return { type: "SCAN_ERROR", kind: "unknown", message: "Form mapping failed." };
  }
}

function summarizeResults(results: FillItemResult[]): FillSummary {
  let filled = 0;
  let failed = 0;
  let skipped = 0;
  let edited = 0;
  for (const item of results) {
    if (item.result === "filled") {
      filled += 1;
    } else if (item.result === "failed") {
      failed += 1;
    } else {
      skipped += 1;
    }
    if (item.edited) {
      edited += 1;
    }
  }
  return { filled, failed, skipped, edited };
}

async function fillFields(
  deps: HandlerDeps,
  message: Extract<Message, { type: "FILL_FIELDS" }>,
): Promise<FillResponse> {
  const config = await deps.storage.load();
  if (config.backendUrl === null || config.token === null) {
    return {
      type: "FILL_ERROR",
      kind: config.needsReconnect ? "reconnect" : "disconnected",
      message: config.needsReconnect ? "Session expired." : "Not connected to the backend.",
    };
  }
  const tab = await deps.tabBridge.getActiveTab();
  if (!tab.allowed || tab.id === null) {
    return {
      type: "FILL_ERROR",
      kind: "restricted",
      message: tab.reason ?? RESTRICTED_PAGE_REASON,
    };
  }
  if (!matchesExpectedTab(tab, message.expectedTabId, message.expectedUrl)) {
    return {
      type: "FILL_ERROR",
      kind: "fill_failed",
      message: "The active tab changed or navigated since scanning. Scan the page again.",
    };
  }

  const targetById = new Map<string, FillFieldTargetInput>(
    message.targets.map((target) => [target.fieldId, target]),
  );
  const priorById = new Map<string, FillItemResult>(
    (message.priorResults ?? []).map((item) => [item.fieldId, item]),
  );
  const metaTypeById = new Map<string, string>(
    message.fieldsMeta.map((field) => [field.fieldId, field.type]),
  );

  const fileCache = new Map<string, FilePayload>();
  const preFailed = new Map<string, FillItemResult>();
  const fillTargets: FillTarget[] = [];

  for (const target of message.targets) {
    if (target.value === null) {
      continue;
    }
    let filePayload: FilePayload | null = null;
    if (isFileRefValue(target.value)) {
      const cached = fileCache.get(target.value.documentId);
      if (cached !== undefined) {
        filePayload = cached;
      } else {
        try {
          filePayload = await deps.api.fetchDocumentFile(
            config.backendUrl,
            config.token,
            target.value.documentId,
          );
          fileCache.set(target.value.documentId, filePayload);
        } catch (error) {
          if (error instanceof ApiError && error.kind === "unauthorized") {
            await deps.storage.clearToken(true);
            return { type: "FILL_ERROR", kind: "reconnect", message: "Session expired." };
          }
          if (error instanceof ApiError && error.kind === "network") {
            return { type: "FILL_ERROR", kind: "unreachable", message: error.message };
          }
          const msg = error instanceof ApiError ? error.message : "Could not download file.";
          preFailed.set(target.fieldId, {
            fieldId: target.fieldId,
            finalValue: target.value,
            edited: !valuesEqual(target.value, target.originalValue),
            result: "failed",
            error: msg,
          });
          continue;
        }
      }
    }
    fillTargets.push({
      fieldId: target.fieldId,
      type: target.type,
      value: target.value,
      dateFormatHint: target.dateFormatHint ?? null,
      file: filePayload,
    });
  }

  let contentResults: FillItemResult[] = [];
  if (fillTargets.length > 0) {
    let fillRes;
    try {
      fillRes = await deps.tabBridge.sendToTab(tab.id, {
        type: "CONTENT_FILL",
        targets: fillTargets,
      });
    } catch (error) {
      logger.error(`Page fill failed: ${errorText(error)}`);
      return {
        type: "FILL_ERROR",
        kind: "fill_failed",
        message: "Could not reach the page to fill fields. Try scanning again.",
      };
    }
    if (!fillRes.ok || !("results" in fillRes)) {
      return {
        type: "FILL_ERROR",
        kind: "fill_failed",
        message: fillRes.ok ? "Unexpected fill response." : fillRes.error,
      };
    }
    contentResults = fillRes.results;
  }

  const contentById = new Map(contentResults.map((item) => [item.fieldId, item]));
  const orderedIds: string[] = [];
  const seen = new Set<string>();
  for (const field of message.fieldsMeta) {
    orderedIds.push(field.fieldId);
    seen.add(field.fieldId);
  }
  for (const target of message.targets) {
    if (!seen.has(target.fieldId)) {
      orderedIds.push(target.fieldId);
      seen.add(target.fieldId);
    }
  }

  const results: FillItemResult[] = orderedIds.map((fieldId) => {
    const failed = preFailed.get(fieldId);
    if (failed !== undefined) {
      return failed;
    }
    const target = targetById.get(fieldId);
    const filled = contentById.get(fieldId);
    if (filled !== undefined) {
      const edited =
        target !== undefined ? !valuesEqual(target.value, target.originalValue) : filled.edited;
      return { ...filled, edited };
    }
    if (target !== undefined) {
      return {
        fieldId,
        finalValue: null,
        edited: target.originalValue !== null,
        result: "skipped",
        error: null,
      };
    }
    const prior = priorById.get(fieldId);
    if (prior !== undefined) {
      return prior;
    }
    return {
      fieldId,
      finalValue: null,
      edited: false,
      result: "skipped",
      error: null,
    };
  });

  try {
    await deps.tabBridge.sendToTab(tab.id, {
      type: "CONTENT_SHOW_RESULT_OVERLAYS",
      items: results.map((item) => ({
        fieldId: item.fieldId,
        result: item.result,
        error: item.error,
      })),
    });
  } catch (error) {
    logger.warn(`Could not show result overlays: ${errorText(error)}`);
  }

  // Never send password field values to the backend log (docs/API.md #58).
  const sanitizedForLog: FillItemResult[] = results.map((item) => {
    const fieldType = metaTypeById.get(item.fieldId) ?? targetById.get(item.fieldId)?.type;
    if (fieldType === "password") {
      return { ...item, finalValue: null };
    }
    return item;
  });

  let savedToLog = true;
  let logError: string | undefined;
  try {
    await deps.api.saveMappings(config.backendUrl, config.token, message.mappingId, sanitizedForLog);
  } catch (error) {
    savedToLog = false;
    if (error instanceof ApiError && error.kind === "unauthorized") {
      await deps.storage.clearToken(true);
      logError = "Session expired; fill log was not saved.";
    } else {
      logger.warn(`Failed to save mapping log: ${errorText(error)}`);
      logError = "Could not save mapping log.";
    }
  }

  return {
    type: "FILL_RESULT",
    results: sanitizedForLog,
    savedToLog,
    ...(logError !== undefined ? { logError } : {}),
    summary: summarizeResults(sanitizedForLog),
  };
}

async function hoverField(
  deps: HandlerDeps,
  message: Extract<Message, { type: "HOVER_FIELD" }>,
): Promise<AckResponse> {
  try {
    const tab = await deps.tabBridge.getActiveTab();
    if (matchesExpectedTab(tab, message.expectedTabId, message.expectedUrl) && tab.id !== null) {
      await deps.tabBridge.sendToTab(tab.id, {
        type: "CONTENT_SHOW_REVIEW_OVERLAYS",
        items: message.items,
        hoveredFieldId: message.hoveredFieldId,
      });
    }
  } catch (error) {
    logger.warn(`Could not update hover overlay: ${errorText(error)}`);
  }
  return { type: "OK" };
}

async function clearOverlays(
  deps: HandlerDeps,
  message: Extract<Message, { type: "CLEAR_OVERLAYS" }>,
): Promise<AckResponse> {
  try {
    const tab = await deps.tabBridge.getActiveTab();
    if (matchesExpectedTab(tab, message.expectedTabId, message.expectedUrl) && tab.id !== null) {
      await deps.tabBridge.sendToTab(tab.id, { type: "CONTENT_CLEAR_OVERLAYS" });
    }
  } catch (error) {
    logger.warn(`Could not clear overlays: ${errorText(error)}`);
  }
  return { type: "OK" };
}

export async function handleMessage(message: Message, deps: HandlerDeps): Promise<MessageResponse> {
  switch (message.type) {
    case "CONNECT":
      return connect(deps, message);
    case "SAVE_BACKEND_URL":
      return saveBackendUrl(deps, message);
    case "CONNECT_VIA_DASHBOARD":
      return startDashboardConnect(deps.connect);
    case "DISCONNECT":
      return disconnect(deps);
    case "GET_STATUS":
      return status(deps);
    case "OPEN_PANEL":
      return openPanel(deps, message.windowId);
    case "GET_ACTIVE_TAB":
      return getActiveTab(deps);
    case "GET_SOURCES":
      return getSources(deps);
    case "SCAN_AND_MAP":
      return scanAndMap(deps, message);
    case "FILL_FIELDS":
      return fillFields(deps, message);
    case "HOVER_FIELD":
      return hoverField(deps, message);
    case "CLEAR_OVERLAYS":
      return clearOverlays(deps, message);
    default: {
      const unreachable: never = message;
      throw new Error(`Unhandled message: ${JSON.stringify(unreachable)}`);
    }
  }
}
