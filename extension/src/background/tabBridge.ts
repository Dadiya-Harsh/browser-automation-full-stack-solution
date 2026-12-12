import { BLOCKED_TAB_PROTOCOLS, CHROME_WEBSTORE_HOSTS } from "../settings";
import type { ContentMessage, ContentResponse } from "../types/forms";

export const RESTRICTED_PAGE_REASON =
  "Extensions can't read chrome:// pages or the Chrome Web Store. Open your form in a normal tab.";

export type ActiveTabInfo = {
  id: number | null;
  url: string | null;
  title: string;
  allowed: boolean;
  reason?: string;
};

export type TabBridge = {
  getActiveTab(): Promise<ActiveTabInfo>;
  injectContentScript(tabId: number): Promise<void>;
  sendToTab(tabId: number, message: ContentMessage): Promise<ContentResponse>;
};

export function evaluateTabUrl(rawUrl: string | undefined | null): {
  url: string | null;
  allowed: boolean;
  reason?: string;
} {
  if (!rawUrl || rawUrl.trim() === "") {
    return {
      url: null,
      allowed: false,
      reason: "Open a web page in this tab, then try again.",
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { url: rawUrl, allowed: false, reason: RESTRICTED_PAGE_REASON };
  }
  if ((BLOCKED_TAB_PROTOCOLS as readonly string[]).includes(parsed.protocol)) {
    return { url: rawUrl, allowed: false, reason: RESTRICTED_PAGE_REASON };
  }
  if (
    (CHROME_WEBSTORE_HOSTS as readonly string[]).includes(parsed.hostname) ||
    (parsed.hostname === "chrome.google.com" && parsed.pathname.startsWith("/webstore"))
  ) {
    return { url: rawUrl, allowed: false, reason: RESTRICTED_PAGE_REASON };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:" && parsed.protocol !== "file:") {
    return { url: rawUrl, allowed: false, reason: RESTRICTED_PAGE_REASON };
  }
  return { url: rawUrl, allowed: true };
}

function isContentResponse(value: unknown): value is ContentResponse {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { ok?: unknown }).ok === "boolean"
  );
}

export function createTabBridge(): TabBridge {
  return {
    async getActiveTab() {
      const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      const evaluated = evaluateTabUrl(tab?.url ?? tab?.pendingUrl);
      return {
        id: typeof tab?.id === "number" ? tab.id : null,
        url: evaluated.url,
        title: tab?.title ?? "",
        allowed: evaluated.allowed,
        ...(evaluated.reason !== undefined ? { reason: evaluated.reason } : {}),
      };
    },

    async injectContentScript(tabId) {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ["content.js"],
      });
    },

    async sendToTab(tabId, message) {
      const response: unknown = await chrome.tabs.sendMessage(tabId, message);
      if (!isContentResponse(response)) {
        throw new Error("The page script did not return a valid response.");
      }
      return response;
    },
  };
}
