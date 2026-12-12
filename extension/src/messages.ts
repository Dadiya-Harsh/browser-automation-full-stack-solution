// One discriminated union for every message between the extension's parts.
export type Message =
  | { type: "CONNECT"; backendUrl: string; token: string }
  | { type: "DISCONNECT" }
  | { type: "GET_STATUS" }
  | { type: "OPEN_PANEL"; windowId: number };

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

export type OpenPanelResponse = { type: "OPENED" } | { type: "OPEN_FAILED"; message: string };

type ResponseMap = {
  CONNECT: StateResponse;
  DISCONNECT: StateResponse;
  GET_STATUS: StateResponse;
  OPEN_PANEL: OpenPanelResponse;
};

export type ResponseFor<T extends MessageType> = ResponseMap[T];
export type MessageResponse = ResponseMap[MessageType];

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

export function isMessage(value: unknown): value is Message {
  if (!isObject(value)) {
    return false;
  }
  switch (value.type) {
    case "CONNECT":
      return typeof value.backendUrl === "string" && typeof value.token === "string";
    case "OPEN_PANEL":
      return typeof value.windowId === "number";
    case "DISCONNECT":
    case "GET_STATUS":
      return true;
    default:
      return false;
  }
}
