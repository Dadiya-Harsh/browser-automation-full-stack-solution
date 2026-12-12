import { errorText, logger } from "../logger";
import { isConnectResultBroadcast, type ConnectionState } from "../messages";
import { sendMessage } from "../messaging";
import { STORAGE_KEYS } from "../settings";
import { applyTheme } from "../theme";
import { sitePermissionPattern } from "../url";
import type {
  ExtensionDocumentItem,
  ExtensionProfileItem,
  MappingSourceType,
} from "../types/forms";
import { connectFromPanel } from "./connect";
import {
  renderSidepanel,
  requireElement,
  updateReadyTabCard,
  updateReviewLiveState,
  updateSourceList,
  type SidepanelCallbacks,
} from "./render";
import {
  buildFillTargets,
  buildRetryPayload,
  createResultRows,
  createReviewRows,
  isRowFillable,
  resolveSelectedSource,
  toggleReviewRowIncluded,
  toOverlayReviewItems,
  updateResultRetryValue,
  updateReviewRowValue,
  type ActiveTabSnapshot,
  type SelectedSourceInfo,
  type SidepanelState,
} from "./reviewState";
import type { PanelActionId } from "./view";

let state: SidepanelState = {
  screen: "loading",
  backendUrl: null,
  connection: { status: "connecting" },
};

let cachedProfiles: ExtensionProfileItem[] = [];
let cachedDocuments: ExtensionDocumentItem[] = [];
let cachedSelection: { type: MappingSourceType; id: string } | null = null;
let cachedSourceTab: MappingSourceType = "profile";
let lastSourceForRescan: SelectedSourceInfo | null = null;
let scanNonce = 0;
let lastHoveredFieldId: string | null = null;
let bootInFlight = false;

function setState(next: SidepanelState): void {
  state = next;
  renderSidepanel(state, callbacks);
}

function openDashboardUrl(rawUrl: string): void {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      void chrome.tabs.create({ url: parsed.toString() });
    }
  } catch {
    // Ignore malformed URLs.
  }
}

function handlePanelAction(id: PanelActionId): void {
  if (id === "retry") {
    void boot();
    return;
  }
  if (id === "scan-again") {
    void startScan(lastSourceForRescan);
    return;
  }
  if (id === "open-dashboard" && state.backendUrl !== null) {
    openDashboardUrl(state.backendUrl);
    return;
  }
  if (id === "open-settings" && state.screen === "edge" && state.edgeKind === "disconnected") {
    void connectFromPanel(state.backendUrl, {
      startConnect: () => sendMessage({ type: "CONNECT_VIA_DASHBOARD" }),
      openOptions: () => void chrome.runtime.openOptionsPage(),
    }).catch((error: unknown) => {
      logger.error(`Dashboard connect failed: ${errorText(error)}`);
      void chrome.runtime.openOptionsPage();
    });
    return;
  }
  void chrome.runtime.openOptionsPage();
}

async function boot(): Promise<void> {
  bootInFlight = true;
  lastHoveredFieldId = null;
  setState({
    screen: "loading",
    backendUrl: state.backendUrl,
    connection: { status: "connecting" },
  });

  try {
    let statusRes;
    try {
      statusRes = await sendMessage({ type: "GET_STATUS" });
    } catch (error) {
      logger.error(`Status check failed: ${errorText(error)}`);
      setState({
        screen: "edge",
        backendUrl: null,
        connection: {
          status: "error",
          kind: "unknown",
          message: "The extension did not answer. Reload it and try again.",
        },
        edgeKind: "error",
        message: "The extension did not answer. Reload it and try again.",
        tab: null,
      });
      return;
    }

    if (statusRes.state.status !== "connected" || statusRes.backendUrl === null) {
      const conn = statusRes.state;
      const edgeKind =
        conn.status === "disconnected"
          ? "disconnected"
          : conn.status === "reconnect"
            ? "reconnect"
            : conn.status === "error" && conn.kind === "unreachable"
              ? "unreachable"
              : "error";
      const message = conn.status === "error" ? conn.message : "";
      setState({
        screen: "edge",
        backendUrl: statusRes.backendUrl,
        connection: conn,
        edgeKind,
        message,
        tab: null,
      });
      return;
    }

    const connection = statusRes.state;
    const backendUrl = statusRes.backendUrl;

    try {
      const [tabRes, sourcesRes] = await Promise.all([
        sendMessage({ type: "GET_ACTIVE_TAB" }),
        sendMessage({ type: "GET_SOURCES" }),
      ]);
      const tab: ActiveTabSnapshot = {
        url: tabRes.url,
        title: tabRes.title,
        allowed: tabRes.allowed,
        reason: tabRes.reason,
      };

      if (sourcesRes.type === "SOURCES_ERROR") {
        if (sourcesRes.kind === "reconnect") {
          setState({
            screen: "edge",
            backendUrl,
            connection: { status: "reconnect" },
            edgeKind: "reconnect",
            message: sourcesRes.message,
            tab,
          });
          return;
        }
        if (sourcesRes.kind === "disconnected") {
          setState({
            screen: "edge",
            backendUrl,
            connection: { status: "disconnected" },
            edgeKind: "disconnected",
            message: sourcesRes.message,
            tab,
          });
          return;
        }
        const errConn: ConnectionState = {
          status: "error",
          kind: sourcesRes.kind === "unreachable" ? "unreachable" : "unknown",
          message: sourcesRes.message,
        };
        setState({
          screen: "edge",
          backendUrl,
          connection: errConn,
          edgeKind: sourcesRes.kind === "unreachable" ? "unreachable" : "error",
          message: sourcesRes.message,
          tab,
        });
        return;
      }

      cachedProfiles = sourcesRes.profiles;
      cachedDocuments = sourcesRes.documents;

      if (!tab.allowed) {
        setState({
          screen: "edge",
          backendUrl,
          connection,
          edgeKind: "restricted",
          message: tab.reason ?? "",
          tab,
        });
        return;
      }

      if (cachedProfiles.length === 0 && cachedDocuments.length === 0) {
        setState({
          screen: "edge",
          backendUrl,
          connection,
          edgeKind: "no_profiles",
          message: "",
          tab,
        });
        return;
      }

      if (cachedSourceTab === "profile" && cachedProfiles.length === 0 && cachedDocuments.length > 0) {
        cachedSourceTab = "document";
      } else if (cachedSourceTab === "document" && cachedDocuments.length === 0 && cachedProfiles.length > 0) {
        cachedSourceTab = "profile";
      }

      const resolved = resolveSelectedSource(
        cachedProfiles,
        cachedDocuments,
        cachedSourceTab,
        cachedSelection,
      );
      cachedSourceTab = resolved.activeTab;
      cachedSelection = resolved.selected ? { type: resolved.selected.type, id: resolved.selected.id } : null;
      lastSourceForRescan = resolved.selected;

      setState({
        screen: "ready",
        backendUrl,
        connection,
        tab,
        activeSourceTab: cachedSourceTab,
        searchQuery: "",
        profiles: cachedProfiles,
        documents: cachedDocuments,
        selectedSource: cachedSelection,
      });
    } catch (error) {
      logger.error(`Sidepanel boot failed: ${errorText(error)}`);
      setState({
        screen: "edge",
        backendUrl,
        connection: { status: "error", kind: "unknown", message: "Could not load extension state." },
        edgeKind: "error",
        message: "Could not load extension state.",
        tab: null,
      });
    }
  } finally {
    bootInFlight = false;
  }
}

async function refreshTabStatus(): Promise<void> {
  if (
    state.screen !== "ready" &&
    !(state.screen === "edge" && (state.edgeKind === "restricted" || state.edgeKind === "no_form"))
  ) {
    return;
  }
  try {
    const tabRes = await sendMessage({ type: "GET_ACTIVE_TAB" });
    const tab: ActiveTabSnapshot = {
      url: tabRes.url,
      title: tabRes.title,
      allowed: tabRes.allowed,
      reason: tabRes.reason,
    };
    if (!tab.allowed) {
      setState({
        screen: "edge",
        backendUrl: state.backendUrl,
        connection: state.connection,
        edgeKind: "restricted",
        message: tab.reason ?? "",
        tab,
      });
      return;
    }
    if (state.screen === "ready") {
      if (tab.url === state.tab.url && tab.title === state.tab.title) {
        return;
      }
      state = { ...state, tab };
      updateReadyTabCard(tab);
      return;
    }
    if (state.connection.status === "connected" && state.backendUrl !== null) {
      if (cachedProfiles.length === 0 && cachedDocuments.length === 0) {
        await boot();
        return;
      }
      const resolved = resolveSelectedSource(
        cachedProfiles,
        cachedDocuments,
        cachedSourceTab,
        cachedSelection,
      );
      setState({
        screen: "ready",
        backendUrl: state.backendUrl,
        connection: state.connection,
        tab,
        activeSourceTab: resolved.activeTab,
        searchQuery: "",
        profiles: cachedProfiles,
        documents: cachedDocuments,
        selectedSource: resolved.selected ? { type: resolved.selected.type, id: resolved.selected.id } : null,
      });
    }
  } catch (error) {
    logger.warn(`Tab refresh failed: ${errorText(error)}`);
  }
}

async function startScan(explicitSource: SelectedSourceInfo | null = null): Promise<void> {
  if (state.connection.status !== "connected" || state.backendUrl === null) {
    return;
  }
  let source = explicitSource;
  if (state.screen === "ready") {
    source = resolveSelectedSource(
      state.profiles,
      state.documents,
      state.activeSourceTab,
      state.selectedSource,
    ).selected;
  } else if (source === null && state.screen === "results") {
    source = state.source;
  }
  if (source === null) {
    return;
  }

  const connection = state.connection;
  const backendUrl = state.backendUrl;
  const cachedTab =
    state.screen === "ready" || state.screen === "results" || state.screen === "edge"
      ? state.tab
      : null;
  const permissionPattern =
    cachedTab?.url !== null && cachedTab?.url !== undefined
      ? sitePermissionPattern(cachedTab.url)
      : null;
  if (permissionPattern !== null && typeof chrome !== "undefined" && chrome.permissions?.request) {
    try {
      const granted = await chrome.permissions.request({ origins: [permissionPattern] });
      if (!granted) {
        setState({
          screen: "edge",
          backendUrl,
          connection,
          edgeKind: "error",
          message: "Allow access to this site when Chrome asks, then try again.",
          tab: cachedTab,
        });
        return;
      }
    } catch (error) {
      logger.error(`Site permission request failed: ${errorText(error)}`);
    }
  }

  let tab: ActiveTabSnapshot;
  try {
    const tabRes = await sendMessage({ type: "GET_ACTIVE_TAB" });
    tab = { url: tabRes.url, title: tabRes.title, allowed: tabRes.allowed, reason: tabRes.reason };
  } catch (error) {
    logger.error(`Tab lookup failed: ${errorText(error)}`);
    setState({
      screen: "edge",
      backendUrl,
      connection: { status: "error", kind: "unknown", message: "Could not read active tab." },
      edgeKind: "error",
      message: "Could not read active tab.",
      tab: null,
    });
    return;
  }

  if (!tab.allowed) {
    setState({
      screen: "edge",
      backendUrl,
      connection,
      edgeKind: "restricted",
      message: tab.reason ?? "",
      tab,
    });
    return;
  }

  lastSourceForRescan = source;
  lastHoveredFieldId = null;

  const currentNonce = ++scanNonce;
  setState({
    screen: "scanning",
    backendUrl,
    connection,
    tab,
    source,
    phase: "scanning",
    fieldCount: null,
  });

  try {
    const res = await sendMessage({
      type: "SCAN_AND_MAP",
      sourceType: source.type,
      sourceId: source.id,
    });
    if (currentNonce !== scanNonce) {
      if (res.type === "SCAN_RESULT") {
        void sendMessage({
          type: "CLEAR_OVERLAYS",
          expectedTabId: res.tabId,
          expectedUrl: res.scan.page.url,
        });
      }
      return;
    }
    if (res.type === "SCAN_NO_FORM") {
      setState({
        screen: "edge",
        backendUrl,
        connection,
        edgeKind: "no_form",
        message: "",
        tab: { url: res.page.url, title: res.page.title, allowed: true },
      });
      return;
    }
    if (res.type === "SCAN_ERROR") {
      if (res.kind === "reconnect") {
        setState({
          screen: "edge",
          backendUrl,
          connection: { status: "reconnect" },
          edgeKind: "reconnect",
          message: res.message,
          tab,
        });
        return;
      }
      if (res.kind === "disconnected") {
        setState({
          screen: "edge",
          backendUrl,
          connection: { status: "disconnected" },
          edgeKind: "disconnected",
          message: res.message,
          tab,
        });
        return;
      }
      if (res.kind === "restricted") {
        setState({
          screen: "edge",
          backendUrl,
          connection,
          edgeKind: "restricted",
          message: res.message,
          tab,
        });
        return;
      }
      if (res.kind === "unreachable") {
        setState({
          screen: "edge",
          backendUrl,
          connection: { status: "error", kind: "unreachable", message: res.message },
          edgeKind: "unreachable",
          message: res.message,
          tab,
        });
        return;
      }
      setState({
        screen: "edge",
        backendUrl,
        connection: { status: "error", kind: "unknown", message: res.message },
        edgeKind: "error",
        message: res.message,
        tab,
      });
      return;
    }

    const rows = createReviewRows(res.scan, res.map);
    const scannedTab: ActiveTabSnapshot = {
      url: res.scan.page.url,
      title: res.scan.page.title,
      allowed: true,
    };
    setState({
      screen: "review",
      backendUrl,
      connection,
      tabId: res.tabId,
      scannedUrl: res.scan.page.url,
      tab: scannedTab,
      source,
      scan: res.scan,
      map: res.map,
      documents: cachedDocuments,
      rows,
      filling: false,
      errorBanner: null,
    });
  } catch (error) {
    if (currentNonce !== scanNonce) {
      return;
    }
    logger.error(`Scan failed: ${errorText(error)}`);
    setState({
      screen: "edge",
      backendUrl,
      connection: { status: "error", kind: "unknown", message: "Scan failed. Try again." },
      edgeKind: "error",
      message: "Scan failed. Try again.",
      tab,
    });
  }
}

async function runFill(): Promise<void> {
  if (state.screen !== "review" || state.filling) {
    return;
  }
  const current = state;
  state = { ...current, filling: true, errorBanner: null };
  updateReviewLiveState(state);
  try {
    const res = await sendMessage({
      type: "FILL_FIELDS",
      mappingId: current.map.mappingId,
      source: current.map.source,
      expectedTabId: current.tabId,
      expectedUrl: current.scannedUrl,
      targets: buildFillTargets(current.rows),
      fieldsMeta: current.scan.fields,
    });
    if (res.type === "FILL_ERROR") {
      if (res.kind === "reconnect") {
        setState({
          screen: "edge",
          backendUrl: current.backendUrl,
          connection: { status: "reconnect" },
          edgeKind: "reconnect",
          message: res.message,
          tab: current.tab,
        });
        return;
      }
      if (res.kind === "unreachable") {
        setState({
          screen: "edge",
          backendUrl: current.backendUrl,
          connection: { status: "error", kind: "unreachable", message: res.message },
          edgeKind: "unreachable",
          message: res.message,
          tab: current.tab,
        });
        return;
      }
      if (res.kind === "restricted") {
        setState({
          screen: "edge",
          backendUrl: current.backendUrl,
          connection: current.connection,
          edgeKind: "restricted",
          message: res.message,
          tab: current.tab,
        });
        return;
      }
      setState({ ...current, filling: false, errorBanner: res.message });
      return;
    }
    setState({
      screen: "results",
      backendUrl: current.backendUrl,
      connection: current.connection,
      tabId: current.tabId,
      scannedUrl: current.scannedUrl,
      tab: current.tab,
      source: current.source,
      scan: current.scan,
      map: current.map,
      documents: current.documents,
      rows: createResultRows(current.scan, res.results, current.map),
      savedToLog: res.savedToLog,
      logError: res.logError,
      errorBanner: null,
      summary: res.summary,
      retrying: false,
    });
  } catch (error) {
    logger.error(`Fill failed: ${errorText(error)}`);
    setState({ ...current, filling: false, errorBanner: "Could not fill fields. Try again." });
  }
}

async function retryFailed(): Promise<void> {
  if (state.screen !== "results" || state.retrying) {
    return;
  }
  const current = state;
  const payload = buildRetryPayload(current.rows);
  if (payload.targets.length === 0) {
    return;
  }
  setState({ ...current, retrying: true, errorBanner: null });
  try {
    const res = await sendMessage({
      type: "FILL_FIELDS",
      mappingId: current.map.mappingId,
      source: current.map.source,
      expectedTabId: current.tabId,
      expectedUrl: current.scannedUrl,
      targets: payload.targets,
      fieldsMeta: payload.fieldsMeta,
      priorResults: payload.priorResults,
    });
    if (res.type === "FILL_ERROR") {
      if (res.kind === "reconnect") {
        setState({
          screen: "edge",
          backendUrl: current.backendUrl,
          connection: { status: "reconnect" },
          edgeKind: "reconnect",
          message: res.message,
          tab: current.tab,
        });
        return;
      }
      if (res.kind === "unreachable") {
        setState({
          screen: "edge",
          backendUrl: current.backendUrl,
          connection: { status: "error", kind: "unreachable", message: res.message },
          edgeKind: "unreachable",
          message: res.message,
          tab: current.tab,
        });
        return;
      }
      if (res.kind === "restricted") {
        setState({
          screen: "edge",
          backendUrl: current.backendUrl,
          connection: current.connection,
          edgeKind: "restricted",
          message: res.message,
          tab: current.tab,
        });
        return;
      }
      setState({
        ...current,
        retrying: false,
        errorBanner: res.message,
      });
      return;
    }
    setState({
      ...current,
      rows: createResultRows(current.scan, res.results, current.map),
      summary: res.summary,
      savedToLog: res.savedToLog,
      logError: res.logError,
      errorBanner: null,
      retrying: false,
    });
  } catch (error) {
    logger.error(`Retry failed: ${errorText(error)}`);
    setState({ ...current, retrying: false, errorBanner: "Could not retry failed fields. Try again." });
  }
}

const callbacks: SidepanelCallbacks = {
  onAction: handlePanelAction,
  onSelectSourceTab: (tab) => {
    if (state.screen !== "ready") {
      return;
    }
    cachedSourceTab = tab;
    const preserved = state.selectedSource?.type === tab ? state.selectedSource : null;
    const resolved = resolveSelectedSource(state.profiles, state.documents, tab, preserved);
    cachedSelection = resolved.selected ? { type: resolved.selected.type, id: resolved.selected.id } : null;
    setState({
      ...state,
      activeSourceTab: tab,
      selectedSource: cachedSelection,
    });
  },
  onSearchQuery: (query) => {
    if (state.screen !== "ready") {
      return;
    }
    state = { ...state, searchQuery: query };
    updateSourceList(state, callbacks);
  },
  onSelectSource: (type, id) => {
    if (state.screen !== "ready") {
      return;
    }
    cachedSelection = { type, id };
    setState({ ...state, selectedSource: cachedSelection });
  },
  onScan: () => {
    void startScan();
  },
  onCancelScan: () => {
    scanNonce += 1;
    void boot();
  },
  onRowValueChange: (fieldId, value) => {
    if (state.screen !== "review") {
      return;
    }
    const prevRow = state.rows.find((row) => row.field.fieldId === fieldId);
    const nextRows = updateReviewRowValue(state.rows, fieldId, value);
    const nextRow = nextRows.find((row) => row.field.fieldId === fieldId);
    state = { ...state, rows: nextRows };
    updateReviewLiveState(state);
    if (prevRow && nextRow && isRowFillable(prevRow) !== isRowFillable(nextRow)) {
      void sendMessage({
        type: "HOVER_FIELD",
        expectedTabId: state.tabId,
        expectedUrl: state.scannedUrl,
        items: toOverlayReviewItems(state.rows),
        hoveredFieldId: lastHoveredFieldId,
      });
    }
  },
  onRowToggle: (fieldId, included) => {
    if (state.screen !== "review") {
      return;
    }
    state = { ...state, rows: toggleReviewRowIncluded(state.rows, fieldId, included) };
    updateReviewLiveState(state);
    void sendMessage({
      type: "HOVER_FIELD",
      expectedTabId: state.tabId,
      expectedUrl: state.scannedUrl,
      items: toOverlayReviewItems(state.rows),
      hoveredFieldId: lastHoveredFieldId,
    });
  },
  onRowHover: (fieldId) => {
    if (state.screen !== "review" || fieldId === lastHoveredFieldId) {
      return;
    }
    lastHoveredFieldId = fieldId;
    void sendMessage({
      type: "HOVER_FIELD",
      expectedTabId: state.tabId,
      expectedUrl: state.scannedUrl,
      items: toOverlayReviewItems(state.rows),
      hoveredFieldId: fieldId,
    });
  },
  onFill: () => {
    void runFill();
  },
  onCancelReview: () => {
    if (state.screen === "review") {
      void sendMessage({
        type: "CLEAR_OVERLAYS",
        expectedTabId: state.tabId,
        expectedUrl: state.scannedUrl,
      });
    }
    void boot();
  },
  onRetryValueChange: (fieldId, value) => {
    if (state.screen !== "results") {
      return;
    }
    state = { ...state, rows: updateResultRetryValue(state.rows, fieldId, value) };
  },
  onRetryFailed: () => {
    void retryFailed();
  },
  onRescan: () => {
    void startScan(state.screen === "results" ? state.source : lastSourceForRescan);
  },
  onDone: () => {
    if (state.screen === "results") {
      void sendMessage({
        type: "CLEAR_OVERLAYS",
        expectedTabId: state.tabId,
        expectedUrl: state.scannedUrl,
      });
    }
    void boot();
  },
};

applyTheme();
requireElement("settings-button").addEventListener("click", () => void chrome.runtime.openOptionsPage());

if (typeof chrome !== "undefined" && chrome.tabs) {
  chrome.tabs.onActivated.addListener(() => void refreshTabStatus());
  chrome.tabs.onUpdated.addListener((_tabId, changeInfo) => {
    if (changeInfo.status === "complete" || typeof changeInfo.url === "string") {
      void refreshTabStatus();
    }
  });
}

if (typeof chrome !== "undefined" && chrome.storage?.onChanged) {
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (
      !bootInFlight &&
      areaName === "local" &&
      (STORAGE_KEYS.backendUrl in changes || STORAGE_KEYS.token in changes)
    ) {
      void boot();
    }
  });
}

if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
  chrome.runtime.onMessage.addListener((message: unknown) => {
    if (!isConnectResultBroadcast(message)) {
      return false;
    }
    const result = message.state;
    if (result === null) {
      void boot();
    } else if (result.status === "error") {
      setState({
        screen: "edge",
        backendUrl: state.backendUrl,
        connection: result,
        edgeKind: result.kind === "unreachable" ? "unreachable" : "error",
        message: result.message,
        tab: null,
      });
    }
    return false;
  });
}

void boot();
