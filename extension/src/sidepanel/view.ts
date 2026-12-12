import type { ConnectionState } from "../messages";
import type { ConfidenceLevel, FillItemResult, ScannedField } from "../types/forms";
import { isFileRefValue, type ActiveTabSnapshot, type EdgeKind } from "./reviewState";

export type PanelActionId =
  | "retry"
  | "open-settings"
  | "reconnect"
  | "scan-again"
  | "open-dashboard";

export type PanelAction = { id: PanelActionId; label: string; primary: boolean };

export type PanelTone = "neutral" | "ok" | "error";

export type PanelView = {
  title: string;
  body: string;
  tone: PanelTone;
  actions: PanelAction[];
  icon?: "link" | "spinner" | "no-form" | "lock" | "offline" | "key" | "empty";
  // The welcome layout is the left-aligned sign-in screen from the design.
  layout?: "welcome";
  steps?: string[];
};

export const NOT_CONNECTED_LABEL = "Not connected";
export const WELCOME_STEPS = ["Pick a profile", "Scan the form on the page", "Review the values, then Fill"];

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
        title: "AutoFill Agent",
        body: "Fills forms in this browser from your saved profiles. You check every value before anything is typed.",
        tone: "neutral",
        actions: [action("open-settings", "Connect to your AutoFill Agent", true)],
        icon: "link",
        layout: "welcome",
        steps: WELCOME_STEPS,
      };
    case "connecting":
      return {
        title: "Connecting",
        body: "Checking your access token with the backend.",
        tone: "neutral",
        actions: [],
        icon: "spinner",
      };
    case "connected":
      return {
        title: "No form on this page",
        body: `Connected as ${state.email}. Open a page with a form, then scan it.`,
        tone: "ok",
        actions: [],
        icon: "no-form",
      };
    case "reconnect":
      return {
        title: "Session expired",
        body: "Your access token was revoked or timed out. Reconnect to keep filling forms.",
        tone: "error",
        actions: [action("reconnect", "Reconnect", true)],
        icon: "key",
      };
    case "error":
      return {
        title: state.kind === "unreachable" ? `Can't reach ${backendHost ?? "the backend"}` : "Something went wrong",
        body: state.message,
        tone: "error",
        actions: [action("retry", "Retry", true), action("open-settings", "Open settings", false)],
        icon: state.kind === "unreachable" ? "offline" : "link",
      };
    default: {
      const unreachable: never = state;
      throw new Error(`Unhandled state: ${JSON.stringify(unreachable)}`);
    }
  }
}

export function getEdgeView(
  edgeKind: EdgeKind,
  backendHost: string | null,
  message: string,
): PanelView {
  switch (edgeKind) {
    case "disconnected":
      return getPanelView({ status: "disconnected" }, backendHost);
    case "reconnect":
      return getPanelView({ status: "reconnect" }, backendHost);
    case "unreachable":
      return {
        title: `Can't reach ${backendHost ?? "the backend"}`,
        body: "Check your internet connection and that your AutoFill Agent backend is running.",
        tone: "error",
        actions: [action("retry", "Retry", true), action("open-settings", "Open settings", false)],
        icon: "offline",
      };
    case "restricted":
      return {
        title: "Chrome doesn't allow this page",
        body:
          message ||
          "Extensions can't read chrome:// pages or the Chrome Web Store. Open your form in a normal tab.",
        tone: "neutral",
        actions: [],
        icon: "lock",
      };
    case "no_form":
      return {
        title: "No form on this page",
        body: "We couldn't find any fields to fill. If the form opens in a pop-up or loads later, open it first, then scan again.",
        tone: "neutral",
        actions: [action("scan-again", "Scan again", true)],
        icon: "no-form",
      };
    case "no_profiles":
      return {
        title: "No profiles yet",
        body: "Upload a resume or any document in your dashboard. It becomes a profile you can fill forms from.",
        tone: "neutral",
        actions: [action("open-dashboard", "Open dashboard", true)],
        icon: "empty",
      };
    case "error":
      return {
        title: "Something went wrong",
        body: message,
        tone: "error",
        actions: [action("retry", "Retry", true), action("open-settings", "Open settings", false)],
        icon: "offline",
      };
    default: {
      const unreachable: never = edgeKind;
      throw new Error(`Unhandled edge kind: ${JSON.stringify(unreachable)}`);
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

export function formatTabLocation(tab: ActiveTabSnapshot | null): {
  host: string;
  path: string;
  badge: string;
  fullText: string;
} {
  if (tab === null || tab.url === null || tab.url === "") {
    return { host: "No active page", path: "", badge: "•", fullText: "No active page" };
  }
  try {
    const parsed = new URL(tab.url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { host: tab.url, path: "", badge: "", fullText: tab.url };
    }
    const host = parsed.host;
    const path = parsed.pathname === "/" && !parsed.search ? "" : `${parsed.pathname}${parsed.search}`;
    const badge = host[0]?.toUpperCase() ?? "A";
    return { host, path, badge, fullText: `${host}${path}` };
  } catch {
    return { host: tab.url, path: "", badge: "•", fullText: tab.url };
  }
}

export function fieldDisplayLabel(field: ScannedField): string {
  const candidates = [field.label, field.ariaLabel, field.placeholder, field.name, field.id];
  for (const item of candidates) {
    if (typeof item === "string" && item.trim() !== "") {
      return item.trim();
    }
  }
  return "Untitled field";
}

export function typeChipLabel(type: string): string {
  switch (type) {
    case "select-one":
    case "select-multiple":
    case "custom-dropdown":
      return "dropdown";
    default:
      return type;
  }
}

export function confidenceBadge(confidence: ConfidenceLevel): {
  label: string;
  className: string;
} {
  switch (confidence) {
    case "high":
      return { label: "High", className: "conf conf-high" };
    case "medium":
      return { label: "Medium", className: "conf conf-medium" };
    case "low":
      return { label: "Low", className: "conf conf-low" };
    case "none":
      return { label: "No match", className: "conf conf-none" };
  }
}

export function formatResultValue(field: ScannedField, result: FillItemResult): {
  text: string;
  muted: boolean;
} {
  if (result.result === "skipped" || result.finalValue === null) {
    if (field.type === "password" && result.result === "filled") {
      return { text: "••••••", muted: false };
    }
    return { text: "No value", muted: true };
  }
  if (field.type === "password") {
    return { text: "••••••", muted: false };
  }
  if (typeof result.finalValue === "boolean") {
    return { text: result.finalValue ? "Ticked" : "Unticked", muted: false };
  }
  if (isFileRefValue(result.finalValue)) {
    return { text: result.finalValue.filename, muted: false };
  }
  if (field.options && field.options.length > 0) {
    const matched = field.options.find((opt) => opt.value === result.finalValue);
    if (matched) {
      return { text: matched.text, muted: false };
    }
  }
  return { text: String(result.finalValue), muted: false };
}
