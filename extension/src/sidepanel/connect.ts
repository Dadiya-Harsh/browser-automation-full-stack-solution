import type { ConnectStartResponse } from "../messages";

export type ConnectDeps = {
  startConnect: () => Promise<ConnectStartResponse>;
  openOptions: () => void;
};

// With a saved backend URL the button runs the dashboard approval flow; otherwise settings is where to start.
export async function connectFromPanel(backendUrl: string | null, deps: ConnectDeps): Promise<void> {
  if (backendUrl === null) {
    deps.openOptions();
    return;
  }
  const response = await deps.startConnect();
  if (response.type === "CONNECT_FAILED") {
    // Most often the host permission is missing, which only the options page can request from a click.
    deps.openOptions();
  }
}
