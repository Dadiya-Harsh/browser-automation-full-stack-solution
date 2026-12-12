import type { ConnectionState } from "../messages";

export type PanelActionId = "retry" | "open-settings" | "reconnect";

export type PanelAction = { id: PanelActionId; label: string; primary: boolean };

export type PanelTone = "neutral" | "ok" | "error";

export type PanelView = {
  title: string;
  body: string;
  tone: PanelTone;
  actions: PanelAction[];
};

const action = (id: PanelActionId, label: string, primary: boolean): PanelAction => ({
  id,
  label,
  primary,
});

// Pure on purpose: the DOM layer only paints what this returns, so every state is unit-testable.
export function getPanelView(state: ConnectionState, backendHost: string | null): PanelView {
  switch (state.status) {
    case "disconnected":
      return {
        title: "Not connected",
        body: "Add your backend URL and an access token in settings to start filling forms.",
        tone: "neutral",
        actions: [action("open-settings", "Open settings", true)],
      };
    case "connecting":
      return {
        title: "Connecting",
        body: "Checking your access token with the backend.",
        tone: "neutral",
        actions: [],
      };
    case "connected":
      return {
        title: "No form on this page",
        body: `Connected as ${state.email}. Open a page with a form, then scan it.`,
        tone: "ok",
        actions: [],
      };
    case "reconnect":
      return {
        title: "Session expired",
        body: "Your access token was revoked or timed out. Reconnect to keep filling forms.",
        tone: "error",
        actions: [action("reconnect", "Reconnect", true)],
      };
    case "error":
      return {
        title: state.kind === "unreachable" ? `Can't reach ${backendHost ?? "the backend"}` : "Something went wrong",
        body: state.message,
        tone: "error",
        actions: [action("retry", "Retry", true), action("open-settings", "Open settings", false)],
      };
    default: {
      const unreachable: never = state;
      throw new Error(`Unhandled state: ${JSON.stringify(unreachable)}`);
    }
  }
}

export function hostOf(backendUrl: string | null): string | null {
  if (backendUrl === null) {
    return null;
  }
  try {
    return new URL(backendUrl).host;
  } catch {
    return null;
  }
}

export function dotClass(state: ConnectionState): string {
  if (state.status === "connected") {
    return "dot dot-ok";
  }
  return state.status === "error" || state.status === "reconnect" ? "dot dot-err" : "dot";
}
