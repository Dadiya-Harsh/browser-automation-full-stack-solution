import type {
  ContentMessage,
  ContentResponse,
  FillResultStatus,
  FillTarget,
  OverlayResultItem,
  OverlayReviewItem,
} from "../types/forms";
import { fillTargets } from "./filler";
import { clearOverlays, showResultOverlays, showReviewOverlays } from "./overlays";
import { scanPage } from "./scanner";

const LISTENER_SYMBOL = Symbol.for("autofill-agent.content-script-registered");
const LOG_PREFIX = "[autofill-agent]";
const VALID_RESULTS = new Set<FillResultStatus>(["filled", "failed", "skipped"]);

type FlaggedWindow = Window & {
  [LISTENER_SYMBOL]?: boolean;
};

// Local error-only logger keeps content.js self-contained (no ES module chunk imports).
function logError(context: string, error: unknown): void {
  const name = error instanceof Error ? error.name : "unknown error";
  console.error(LOG_PREFIX, `${context}: ${name}`);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isFillTarget(value: unknown): value is FillTarget {
  return (
    isObject(value) &&
    typeof value.fieldId === "string" &&
    typeof value.type === "string" &&
    "value" in value
  );
}

function isOverlayReviewItem(value: unknown): value is OverlayReviewItem {
  return (
    isObject(value) &&
    typeof value.fieldId === "string" &&
    typeof value.index === "number" &&
    typeof value.included === "boolean"
  );
}

function isOverlayResultItem(value: unknown): value is OverlayResultItem {
  return (
    isObject(value) &&
    typeof value.fieldId === "string" &&
    typeof value.result === "string" &&
    VALID_RESULTS.has(value.result as FillResultStatus) &&
    (value.error === null || typeof value.error === "string")
  );
}

export function isContentMessage(value: unknown): value is ContentMessage {
  if (!isObject(value)) {
    return false;
  }
  switch (value.type) {
    case "CONTENT_SCAN":
    case "CONTENT_CLEAR_OVERLAYS":
      return true;
    case "CONTENT_FILL":
      return Array.isArray(value.targets) && value.targets.every(isFillTarget);
    case "CONTENT_SHOW_REVIEW_OVERLAYS":
      return (
        Array.isArray(value.items) &&
        value.items.every(isOverlayReviewItem) &&
        (value.hoveredFieldId === undefined ||
          value.hoveredFieldId === null ||
          typeof value.hoveredFieldId === "string")
      );
    case "CONTENT_SHOW_RESULT_OVERLAYS":
      return Array.isArray(value.items) && value.items.every(isOverlayResultItem);
    default:
      return false;
  }
}

export function handleContentMessage(
  message: ContentMessage,
  sendResponse: (response: ContentResponse) => void,
): boolean {
  try {
    switch (message.type) {
      case "CONTENT_SCAN":
        sendResponse({ ok: true, scan: scanPage(document, window) });
        return false;
      case "CONTENT_SHOW_REVIEW_OVERLAYS":
        showReviewOverlays(message.items, message.hoveredFieldId, document);
        sendResponse({ ok: true });
        return false;
      case "CONTENT_SHOW_RESULT_OVERLAYS":
        showResultOverlays(message.items, document);
        sendResponse({ ok: true });
        return false;
      case "CONTENT_CLEAR_OVERLAYS":
        clearOverlays(document);
        sendResponse({ ok: true });
        return false;
      case "CONTENT_FILL":
        fillTargets(message.targets, document)
          .then((results) => sendResponse({ ok: true, results }))
          .catch((error: unknown) => {
            logError("CONTENT_FILL failed", error);
            sendResponse({
              ok: false,
              error: error instanceof Error ? error.name : "Fill failed",
            });
          });
        return true;
    }
  } catch (error: unknown) {
    logError(`Message ${message.type} failed`, error);
    sendResponse({
      ok: false,
      error: error instanceof Error ? error.name : "Content script error",
    });
    return false;
  }
}

// Only this extension's own background may drive the page; ignore anything else.
function isOwnExtensionSender(sender: chrome.runtime.MessageSender): boolean {
  return sender.id === chrome.runtime.id;
}

export function registerContentListener(win: FlaggedWindow = window): void {
  if (win[LISTENER_SYMBOL]) {
    return;
  }
  win[LISTENER_SYMBOL] = true;

  chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    if (!isOwnExtensionSender(sender) || !isContentMessage(message)) {
      return false;
    }
    return handleContentMessage(message, sendResponse as (response: ContentResponse) => void);
  });
}

if (typeof window !== "undefined" && typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
  registerContentListener(window as FlaggedWindow);
}
