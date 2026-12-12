import { createApiClient } from "../api/client";
import { errorText, logger } from "../logger";
import { isMessage } from "../messages";
import { createStorage } from "../storage";
import {
  buildDeviceName,
  createPendingStore,
  handleConnectTabRemoved,
  handleConnectTabUpdate,
  type ConnectTabDeps,
} from "./connectFlow";
import { handleMessage, type HandlerDeps } from "./handler";
import { isTrustedExtensionSender } from "./sender";
import { createTabBridge } from "./tabBridge";

// The service worker can be stopped at any time, so keep no state here; use chrome.storage.
const storage = createStorage();
const api = createApiClient();
const pending = createPendingStore();
const hasHostPermission = (pattern: string): Promise<boolean> => chrome.permissions.contains({ origins: [pattern] });

const deps: HandlerDeps = {
  storage,
  api,
  tabBridge: createTabBridge(),
  hasHostPermission,
  openPanel: async (windowId) => {
    await chrome.sidePanel.open({ windowId });
  },
  connect: {
    storage,
    pending,
    hasHostPermission,
    openTab: async (url) => (await chrome.tabs.create({ url })).id,
    deviceName: () => buildDeviceName(),
    now: () => Date.now(),
  },
};

const connectTabDeps: ConnectTabDeps = {
  storage,
  api,
  pending,
  closeTab: (tabId) => chrome.tabs.remove(tabId),
  // No receiver is normal when the options page and side panel are closed.
  broadcast: (result) => {
    chrome.runtime.sendMessage(result).catch(() => undefined);
  },
  now: () => Date.now(),
};

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch((error: unknown) => logger.error(`Side panel setup failed: ${errorText(error)}`));
});

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  if (!isTrustedExtensionSender(sender, chrome.runtime.id) || !isMessage(message)) {
    return false;
  }
  handleMessage(message, deps)
    .then(sendResponse)
    .catch((error: unknown) => {
      logger.error(`Message ${message.type} failed: ${errorText(error)}`);
      sendResponse(undefined);
    });
  return true;
});

// Registered at the top level so a woken worker still receives the event; state comes from storage.
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  handleConnectTabUpdate(connectTabDeps, tabId, changeInfo.url).catch((error: unknown) =>
    logger.error(`Connect tab update failed: ${errorText(error)}`),
  );
});

chrome.tabs.onRemoved.addListener((tabId) => {
  handleConnectTabRemoved(connectTabDeps, tabId).catch((error: unknown) =>
    logger.error(`Connect tab cleanup failed: ${errorText(error)}`),
  );
});
