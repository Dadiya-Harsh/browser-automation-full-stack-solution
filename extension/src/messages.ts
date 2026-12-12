import type {
  ExtensionDocumentItem,
  ExtensionProfileItem,
  FillItemResult,
  MapResponse,
  MappedFieldValue,
  MappingSource,
  MappingSourceType,
  OverlayReviewItem,
  ScannedField,
  ScannedPage,
  ScanResult,
} from "./types/forms";

export type FillFieldTargetInput = {
  fieldId: string;
  type: string;
  value: MappedFieldValue;
  originalValue: MappedFieldValue;
  dateFormatHint?: string | null;
};

// One discriminated union for every message between the extension's parts.
export type Message =
  | { type: "CONNECT"; backendUrl: string; token: string }
  | { type: "SAVE_BACKEND_URL"; backendUrl: string }
  | { type: "CONNECT_VIA_DASHBOARD" }
  | { type: "DISCONNECT" }
  | { type: "GET_STATUS" }
  | { type: "OPEN_PANEL"; windowId: number }
  | { type: "GET_ACTIVE_TAB" }
  | { type: "GET_SOURCES" }
  | { type: "SCAN_AND_MAP"; sourceType: MappingSourceType; sourceId: string }
  | {
      type: "FILL_FIELDS";
      mappingId: string;
      source: MappingSource;
      expectedTabId: number;
      expectedUrl: string;
      targets: FillFieldTargetInput[];
      fieldsMeta: ScannedField[];
      priorResults?: FillItemResult[];
    }
  | {
      type: "HOVER_FIELD";
      expectedTabId: number;
      expectedUrl: string;
      items: OverlayReviewItem[];
      hoveredFieldId: string | null;
    }
  | { type: "CLEAR_OVERLAYS"; expectedTabId: number; expectedUrl: string };

export type MessageType = Message["type"];

export type ErrorKind = "unreachable" | "permission" | "invalid_token" | "invalid_url" | "unknown";

// "connecting" is only ever set by the UI while a request is in flight.
export type ConnectionState =
  | { status: "disconnected" }
  | { status: "connecting" }
  | { status: "connected"; email: string; tokenName: string }
  | { status: "reconnect" }
  | { status: "error"; kind: ErrorKind; message: string };

export type StateResponse = {
  type: "STATE";
  state: ConnectionState;
  backendUrl: string | null;
};

export type ConnectStartResponse =
  | { type: "CONNECT_STARTED" }
  | {
      type: "CONNECT_FAILED";
      kind: "no_url" | "invalid_url" | "permission" | "open_failed";
      message: string;
    };

// Sent by the background when the dashboard flow ends. A null state means "ask again with GET_STATUS".
export type ConnectResultBroadcast = { type: "CONNECT_RESULT"; state: ConnectionState | null };

export function isConnectResultBroadcast(value: unknown): value is ConnectResultBroadcast {
  return isObject(value) && value.type === "CONNECT_RESULT" && (value.state === null || isObject(value.state));
}

export type OpenPanelResponse = { type: "OPENED" } | { type: "OPEN_FAILED"; message: string };

export type ActiveTabResponse = {
  type: "ACTIVE_TAB";
  url: string | null;
  title: string;
  allowed: boolean;
  reason?: string;
};

export type SourcesResponse =
  | {
      type: "SOURCES";
      profiles: ExtensionProfileItem[];
      documents: ExtensionDocumentItem[];
    }
  | {
      type: "SOURCES_ERROR";
      kind: "disconnected" | "reconnect" | "unreachable" | "http" | "unknown";
      message: string;
    };

export type ScanAndMapResponse =
  | {
      type: "SCAN_RESULT";
      tabId: number;
      scan: ScanResult;
      map: MapResponse;
    }
  | {
      type: "SCAN_NO_FORM";
      page: ScannedPage;
    }
  | {
      type: "SCAN_ERROR";
      kind: "disconnected" | "reconnect" | "restricted" | "unreachable" | "api" | "scan_failed" | "unknown";
      message: string;
      status?: number;
    };

export type FillSummary = {
  filled: number;
  failed: number;
  skipped: number;
  edited: number;
};

export type FillResponse =
  | {
      type: "FILL_RESULT";
      results: FillItemResult[];
      savedToLog: boolean;
      logError?: string;
      summary: FillSummary;
    }
  | {
      type: "FILL_ERROR";
      kind: "disconnected" | "reconnect" | "restricted" | "unreachable" | "fill_failed" | "unknown";
      message: string;
    };

export type AckResponse = { type: "OK" };

type ResponseMap = {
  CONNECT: StateResponse;
  SAVE_BACKEND_URL: StateResponse;
  CONNECT_VIA_DASHBOARD: ConnectStartResponse;
  DISCONNECT: StateResponse;
  GET_STATUS: StateResponse;
  OPEN_PANEL: OpenPanelResponse;
  GET_ACTIVE_TAB: ActiveTabResponse;
  GET_SOURCES: SourcesResponse;
  SCAN_AND_MAP: ScanAndMapResponse;
  FILL_FIELDS: FillResponse;
  HOVER_FIELD: AckResponse;
  CLEAR_OVERLAYS: AckResponse;
};

export type ResponseFor<T extends MessageType> = ResponseMap[T];
export type MessageResponse = ResponseMap[MessageType];

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const isSourceType = (value: unknown): value is MappingSourceType =>
  value === "profile" || value === "document";

export function isMessage(value: unknown): value is Message {
  if (!isObject(value)) {
    return false;
  }
  switch (value.type) {
    case "CONNECT":
      return typeof value.backendUrl === "string" && typeof value.token === "string";
    case "SAVE_BACKEND_URL":
      return typeof value.backendUrl === "string";
    case "OPEN_PANEL":
      return typeof value.windowId === "number";
    case "CONNECT_VIA_DASHBOARD":
    case "DISCONNECT":
    case "GET_STATUS":
    case "GET_ACTIVE_TAB":
    case "GET_SOURCES":
      return true;
    case "CLEAR_OVERLAYS":
      return typeof value.expectedTabId === "number" && typeof value.expectedUrl === "string";
    case "SCAN_AND_MAP":
      return isSourceType(value.sourceType) && typeof value.sourceId === "string";
    case "FILL_FIELDS":
      return (
        typeof value.mappingId === "string" &&
        isObject(value.source) &&
        isSourceType(value.source.type) &&
        typeof value.source.id === "string" &&
        typeof value.expectedTabId === "number" &&
        typeof value.expectedUrl === "string" &&
        Array.isArray(value.targets) &&
        Array.isArray(value.fieldsMeta) &&
        (value.priorResults === undefined || Array.isArray(value.priorResults))
      );
    case "HOVER_FIELD":
      return (
        typeof value.expectedTabId === "number" &&
        typeof value.expectedUrl === "string" &&
        Array.isArray(value.items) &&
        (typeof value.hoveredFieldId === "string" || value.hoveredFieldId === null)
      );
    default:
      return false;
  }
}
