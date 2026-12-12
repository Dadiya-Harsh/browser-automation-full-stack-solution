import { createApiClient } from "../api/client";
import { errorText, logger } from "../logger";
import { isMessage } from "../messages";
import { createStorage } from "../storage";
import { handleMessage, type HandlerDeps } from "./handler";
import { isTrustedExtensionSender } from "./sender";
import { createTabBridge } from "./tabBridge";

// The service worker can be stopped at any time, so keep no state here; use chrome.storage.
const deps: HandlerDeps = {
  storage: createStorage(),
  api: createApiClient(),
  tabBridge: createTabBridge(),
  hasHostPermission: (pattern) => chrome.permissions.contains({ origins: [pattern] }),
  openPanel: async (windowId) => {
    await chrome.sidePanel.open({ windowId });
  },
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
