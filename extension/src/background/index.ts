import { isMessage } from "../messages";
import { handleMessage } from "./handler";

// The service worker can be stopped at any time, so keep no state here; use chrome.storage.
chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  if (!isMessage(message)) {
    return false;
  }
  sendResponse(handleMessage(message));
  return false;
});
