import type { ConnectionState } from "../messages";

export type StatusView = { text: string; tone: "neutral" | "ok" | "error"; canDisconnect: boolean };

export function getStatusView(state: ConnectionState): StatusView {
  switch (state.status) {
    case "disconnected":
      return { text: "Not connected", tone: "neutral", canDisconnect: false };
    case "connecting":
      return { text: "Connecting…", tone: "neutral", canDisconnect: false };
    case "connected":
      return { text: `Connected as ${state.email}`, tone: "ok", canDisconnect: true };
    case "reconnect":
      return { text: "Token revoked. Paste a new token to reconnect.", tone: "error", canDisconnect: false };
    case "error":
      return { text: state.message, tone: "error", canDisconnect: false };
    default: {
      const unreachable: never = state;
      throw new Error(`Unhandled state: ${JSON.stringify(unreachable)}`);
    }
  }
}
