import { errorText, logger } from "../logger";
import { isConnectResultBroadcast, type ConnectionState, type StateResponse } from "../messages";
import { sendMessage } from "../messaging";
import { BACKEND_URL_PLACEHOLDER, MASKED_TOKEN_PLACEHOLDER } from "../settings";
import { applyTheme } from "../theme";
import { validateBackendUrl } from "../url";
import { requireElement } from "../sidepanel/render";
import { ACTION_LABELS, getStatusView, hostOf, type StatusAction } from "./form";

const urlInput = requireElement("backend-url") as HTMLInputElement;
const tokenInput = requireElement("token") as HTMLInputElement;
const saveButton = requireElement("save-button") as HTMLButtonElement;
const useTokenButton = requireElement("use-token-button") as HTMLButtonElement;
const statusAction = requireElement("status-action") as HTMLButtonElement;
const banner = requireElement("permission-banner");
const connectButton = requireElement("connect-button") as HTMLButtonElement;
const tokenToggle = requireElement("token-toggle") as HTMLButtonElement;
const tokenForm = requireElement("token-form");

const CONNECT_NEEDS_URL_HINT = "Save the backend URL first.";

let currentAction: StatusAction = null;
let savedBackendUrl: string | null = null;

function showStatus(state: ConnectionState): void {
  const view = getStatusView(state);
  requireElement("status").className = `status status-${view.tone}`;
  requireElement("status-dot").className = `dot dot-${view.tone}`;
  requireElement("status-title").textContent = view.title;
  const detail = requireElement("status-detail");
  detail.textContent = view.detail ?? "";
  detail.hidden = view.detail === null;
  currentAction = view.action;
  statusAction.hidden = view.action === null;
  if (view.action !== null) {
    statusAction.textContent = ACTION_LABELS[view.action];
    statusAction.classList.toggle("btn-reconnect", view.action === "reconnect");
  }
  // The token is never read back: a saved one only shows as a masked placeholder.
  tokenInput.placeholder = state.status === "connected" ? MASKED_TOKEN_PLACEHOLDER : "afa_tok_...";
}

function updateConnectAvailability(): void {
  connectButton.disabled = savedBackendUrl === null;
  requireElement("connect-error").textContent = savedBackendUrl === null ? CONNECT_NEEDS_URL_HINT : "";
}

function apply(response: StateResponse): void {
  savedBackendUrl = response.backendUrl;
  if (response.backendUrl !== null) {
    urlInput.value = response.backendUrl;
  }
  updateConnectAvailability();
  tokenInput.value = "";
  showStatus(response.state);
}

function clearErrors(): void {
  requireElement("url-error").textContent = "";
  requireElement("token-error").textContent = "";
}

async function requestHostAccess(pattern: string): Promise<boolean> {
  try {
    return await chrome.permissions.request({ origins: [pattern] });
  } catch (error) {
    logger.error(`Permission request failed: ${errorText(error)}`);
    return false;
  }
}

async function saveUrl(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  clearErrors();
  const url = validateBackendUrl(urlInput.value);
  if (!url.ok) {
    requireElement("url-error").textContent = url.reason;
    return;
  }
  requireElement("permission-host").textContent = hostOf(url.origin);
  banner.hidden = false;
  saveButton.disabled = true;
  try {
    // Must run straight from the click: Chrome only shows the prompt for a user gesture.
    if (!(await requestHostAccess(url.permissionPattern))) {
      banner.hidden = true;
      requireElement("url-error").textContent = "Allow access to the backend when Chrome asks, then save again.";
      return;
    }
    apply(await sendMessage({ type: "SAVE_BACKEND_URL", backendUrl: url.origin }));
  } catch (error) {
    logger.error(`Save failed: ${errorText(error)}`);
    showStatus({ status: "error", kind: "unknown", message: "Could not save. Try again." });
  } finally {
    saveButton.disabled = false;
  }
}

async function connectViaDashboard(): Promise<void> {
  const url = validateBackendUrl(savedBackendUrl ?? "");
  const errorLine = requireElement("connect-error");
  errorLine.textContent = "";
  if (!url.ok) {
    errorLine.textContent = savedBackendUrl === null ? CONNECT_NEEDS_URL_HINT : url.reason;
    return;
  }
  connectButton.disabled = true;
  try {
    // Must run straight from the click: Chrome only shows the prompt for a user gesture.
    if (!(await requestHostAccess(url.permissionPattern))) {
      errorLine.textContent = "Allow access to the backend when Chrome asks, then try again.";
      return;
    }
    const response = await sendMessage({ type: "CONNECT_VIA_DASHBOARD" });
    if (response.type === "CONNECT_FAILED") {
      errorLine.textContent = response.message;
      return;
    }
    showStatus({ status: "connecting" });
  } catch (error) {
    logger.error(`Dashboard connect failed: ${errorText(error)}`);
    errorLine.textContent = "Could not open the dashboard. Try again.";
  } finally {
    connectButton.disabled = savedBackendUrl === null;
  }
}

function toggleTokenForm(): void {
  const open = tokenForm.hidden;
  tokenForm.hidden = !open;
  tokenToggle.setAttribute("aria-expanded", String(open));
  tokenToggle.textContent = open ? "Hide token box" : "Paste a token instead";
  if (open) {
    tokenInput.focus();
  }
}

async function refreshStatus(): Promise<void> {
  try {
    apply(await sendMessage({ type: "GET_STATUS" }));
  } catch (error) {
    logger.error(`Status check failed: ${errorText(error)}`);
    showStatus({ status: "error", kind: "unknown", message: "The extension did not answer." });
  }
}

async function useToken(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  clearErrors();
  const url = validateBackendUrl(urlInput.value);
  if (!url.ok) {
    requireElement("url-error").textContent = url.reason;
    return;
  }
  if (tokenInput.value.trim() === "") {
    requireElement("token-error").textContent = "Paste an access token.";
    return;
  }
  useTokenButton.disabled = true;
  showStatus({ status: "connecting" });
  try {
    await requestHostAccess(url.permissionPattern);
    apply(await sendMessage({ type: "CONNECT", backendUrl: url.origin, token: tokenInput.value }));
  } catch (error) {
    logger.error(`Connect failed: ${errorText(error)}`);
    showStatus({ status: "error", kind: "unknown", message: "Could not connect. Try again." });
  } finally {
    useTokenButton.disabled = false;
  }
}

async function runStatusAction(): Promise<void> {
  if (currentAction === "reconnect") {
    tokenInput.focus();
    return;
  }
  try {
    const message = currentAction === "disconnect" ? { type: "DISCONNECT" } : { type: "GET_STATUS" };
    apply(await sendMessage(message as { type: "DISCONNECT" } | { type: "GET_STATUS" }));
  } catch (error) {
    logger.error(`Status action failed: ${errorText(error)}`);
    showStatus({ status: "error", kind: "unknown", message: "The extension did not answer." });
  }
}

async function init(): Promise<void> {
  urlInput.placeholder = BACKEND_URL_PLACEHOLDER;
  updateConnectAvailability();
  await refreshStatus();
}

applyTheme();
requireElement("url-form").addEventListener("submit", (event) => void saveUrl(event as SubmitEvent));
requireElement("token-form").addEventListener("submit", (event) => void useToken(event as SubmitEvent));
connectButton.addEventListener("click", () => void connectViaDashboard());
tokenToggle.addEventListener("click", toggleTokenForm);
chrome.runtime.onMessage.addListener((message: unknown) => {
  if (!isConnectResultBroadcast(message)) {
    return false;
  }
  if (message.state === null) {
    void refreshStatus();
  } else {
    showStatus(message.state);
  }
  return false;
});
statusAction.addEventListener("click", () => void runStatusAction());
urlInput.addEventListener("input", () => {
  banner.hidden = true;
});
void init();
