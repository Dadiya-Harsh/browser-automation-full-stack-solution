import type { ConnectionState } from "../messages";
import { dotClass, getPanelView, hostOf, type PanelActionId } from "./view";

export function renderPanel(
  state: ConnectionState,
  backendUrl: string | null,
  onAction: (id: PanelActionId) => void,
): void {
  const host = hostOf(backendUrl);
  const view = getPanelView(state, host);
  const root = requireElement("state");
  root.className = `state state-${view.tone}`;

  const title = document.createElement("h2");
  title.textContent = view.title;
  const body = document.createElement("p");
  body.textContent = view.body;
  const actions = document.createElement("div");
  actions.className = "actions";
  for (const item of view.actions) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = item.primary ? "btn btn-primary" : "btn";
    button.textContent = item.label;
    button.addEventListener("click", () => onAction(item.id));
    actions.append(button);
  }
  root.replaceChildren(title, body, actions);

  requireElement("host-label").textContent = host ?? "not set";
  requireElement("host-dot").className = dotClass(state);
}

export function requireElement(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (element === null) {
    throw new Error(`Missing element #${id}`);
  }
  return element;
}
