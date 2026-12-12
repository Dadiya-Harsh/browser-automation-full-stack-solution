import type { ConnectionState } from "../messages";

export type StatusTone = "neutral" | "ok" | "error";
// What the button inside the status box does; null means no button.
export type StatusAction = "disconnect" | "retry" | "reconnect" | null;

export type StatusView = {
  title: string;
  detail: string | null;
  tone: StatusTone;
  action: StatusAction;
};

export const ACTION_LABELS: Record<Exclude<StatusAction, null>, string> = {
  disconnect: "Disconnect",
  retry: "Try again",
  reconnect: "Reconnect",
};

export function getStatusView(state: ConnectionState): StatusView {
  switch (state.status) {
    case "disconnected":
      return { title: "Not connected", detail: null, tone: "neutral", action: null };
    case "connecting":
      return { title: "Connecting…", detail: null, tone: "neutral", action: null };
    case "connected":
      return { title: `Connected as ${state.email}`, detail: null, tone: "ok", action: "disconnect" };
    case "reconnect":
      return {
        title: "Token revoked",
        detail: "This browser was removed from your dashboard.",
        tone: "error",
        action: "reconnect",
      };
    case "error":
      if (state.kind === "unreachable") {
        return {
          title: "Can't reach this URL",
          detail: "Check the address and that the backend is running.",
          tone: "error",
          action: "retry",
        };
      }
      return { title: state.message, detail: null, tone: "error", action: null };
    default: {
      const unreachable: never = state;
      throw new Error(`Unhandled state: ${JSON.stringify(unreachable)}`);
    }
  }
}

export function hostOf(origin: string): string {
  try {
    return new URL(origin).host;
  } catch {
    return origin;
  }
}
