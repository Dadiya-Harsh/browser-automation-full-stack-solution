import { errorText, logger } from "../logger";
import type { ConnectionState, StateResponse } from "../messages";
import { sendMessage } from "../messaging";
import { BACKEND_URL_PLACEHOLDER, MASKED_TOKEN_PLACEHOLDER } from "../settings";
import { validateBackendUrl } from "../url";
import { requireElement } from "../sidepanel/render";
import { getStatusView } from "./form";

const urlInput = requireElement("backend-url") as HTMLInputElement;
const tokenInput = requireElement("token") as HTMLInputElement;
const connectButton = requireElement("connect-button") as HTMLButtonElement;
const disconnectButton = requireElement("disconnect-button") as HTMLButtonElement;

function showStatus(state: ConnectionState): void {
  const view = getStatusView(state);
  const status = requireElement("status");
  status.textContent = view.text;
  status.className = `status status-${view.tone}`;
  disconnectButton.hidden = !view.canDisconnect;
  tokenInput.placeholder = view.canDisconnect ? MASKED_TOKEN_PLACEHOLDER : "";
}

function apply(response: StateResponse): void {
  if (response.backendUrl !== null) {
    urlInput.value = response.backendUrl;
  }
  tokenInput.value = "";
  showStatus(response.state);
}

async function connect(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  requireElement("url-error").textContent = "";
  requireElement("token-error").textContent = "";
  const url = validateBackendUrl(urlInput.value);
  if (!url.ok) {
    requireElement("url-error").textContent = url.reason;
    return;
  }
  if (tokenInput.value.trim() === "") {
    requireElement("token-error").textContent = "Paste an access token.";
    return;
  }
  connectButton.disabled = true;
  showStatus({ status: "connecting" });
  try {
    // Must run straight from the click: Chrome only shows the prompt for a user gesture.
    await chrome.permissions.request({ origins: [url.permissionPattern] });
    apply(await sendMessage({ type: "CONNECT", backendUrl: url.origin, token: tokenInput.value }));
  } catch (error) {
    logger.error(`Connect failed: ${errorText(error)}`);
    showStatus({ status: "error", kind: "unknown", message: "Could not connect. Try again." });
  } finally {
    connectButton.disabled = false;
  }
}

async function disconnect(): Promise<void> {
  try {
    apply(await sendMessage({ type: "DISCONNECT" }));
  } catch (error) {
    logger.error(`Disconnect failed: ${errorText(error)}`);
    showStatus({ status: "error", kind: "unknown", message: "Could not disconnect. Try again." });
  }
}

async function init(): Promise<void> {
  urlInput.placeholder = BACKEND_URL_PLACEHOLDER;
  try {
    apply(await sendMessage({ type: "GET_STATUS" }));
  } catch (error) {
    logger.error(`Status check failed: ${errorText(error)}`);
    showStatus({ status: "error", kind: "unknown", message: "The extension did not answer." });
  }
}

requireElement("connect-form").addEventListener("submit", (event) => void connect(event as SubmitEvent));
disconnectButton.addEventListener("click", () => void disconnect());
void init();
