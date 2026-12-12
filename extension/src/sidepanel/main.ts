import { errorText, logger } from "../logger";
import type { ConnectionState } from "../messages";
import { sendMessage } from "../messaging";
import { renderPanel, requireElement } from "./render";
import type { PanelActionId } from "./view";

const FAILURE: ConnectionState = {
  status: "error",
  kind: "unknown",
  message: "The extension did not answer. Reload it and try again.",
};

async function refresh(): Promise<void> {
  renderPanel({ status: "connecting" }, null, handleAction);
  try {
    const response = await sendMessage({ type: "GET_STATUS" });
    renderPanel(response.state, response.backendUrl, handleAction);
  } catch (error) {
    logger.error(`Status check failed: ${errorText(error)}`);
    renderPanel(FAILURE, null, handleAction);
  }
}

function handleAction(id: PanelActionId): void {
  if (id === "retry") {
    void refresh();
    return;
  }
  void chrome.runtime.openOptionsPage();
}

requireElement("settings-button").addEventListener("click", () => handleAction("open-settings"));
void refresh();
