// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderSidepanel, type SidepanelCallbacks } from "./render";
import type { SidepanelState } from "./reviewState";

const PANEL_SHELL = `
  <span id="host-dot"></span><span id="host-label"></span><main id="state"></main>`;

function edgeState(overrides: Partial<Extract<SidepanelState, { screen: "edge" }>>): SidepanelState {
  return {
    screen: "edge",
    backendUrl: null,
    connection: { status: "disconnected" },
    edgeKind: "disconnected",
    message: "",
    tab: null,
    ...overrides,
  };
}

function render(state: SidepanelState) {
  const onAction = vi.fn();
  renderSidepanel(state, { onAction } as unknown as SidepanelCallbacks);
  return onAction;
}

describe("side panel sign-in and edge states", () => {
  beforeEach(() => {
    document.body.innerHTML = PANEL_SHELL;
  });

  it("shows the welcome screen with steps, connect button and the submit note when not connected", () => {
    const onAction = render(edgeState({}));

    const root = document.getElementById("state") as HTMLElement;
    expect(root.querySelector("h2")?.textContent).toBe("AutoFill Agent");
    expect(Array.from(root.querySelectorAll(".welcome-steps li")).map((li) => li.textContent)).toEqual([
      "1Pick a profile",
      "2Scan the form on the page",
      "3Review the values, then Fill",
    ]);
    expect(root.textContent).toContain("Submit is never clicked for you.");
    expect(document.getElementById("host-label")?.textContent).toBe("Not connected");

    (root.querySelector("button") as HTMLButtonElement).click();
    expect(onAction).toHaveBeenCalledWith("open-settings");
  });

  it("shows Retry and Open settings when the backend is unreachable", () => {
    render(
      edgeState({
        backendUrl: "https://dash.example.com",
        connection: { status: "error", kind: "unreachable", message: "x" },
        edgeKind: "unreachable",
      }),
    );

    const root = document.getElementById("state") as HTMLElement;
    expect(root.querySelector("h2")?.textContent).toBe("Can't reach dash.example.com");
    expect(Array.from(root.querySelectorAll("button")).map((b) => b.textContent)).toEqual(["Retry", "Open settings"]);
    expect(document.getElementById("host-dot")?.className).toBe("dot dot-err");
  });

  it("shows Reconnect when the session expired", () => {
    const onAction = render(
      edgeState({ backendUrl: "https://dash.example.com", connection: { status: "reconnect" }, edgeKind: "reconnect" }),
    );

    const root = document.getElementById("state") as HTMLElement;
    expect(root.querySelector("h2")?.textContent).toBe("Session expired");
    (root.querySelector("button") as HTMLButtonElement).click();
    expect(onAction).toHaveBeenCalledWith("reconnect");
  });

  it("shows the restricted page note with the page card and no buttons", () => {
    render(
      edgeState({
        backendUrl: "https://dash.example.com",
        connection: { status: "connected", email: "a@b.c", tokenName: "t" },
        edgeKind: "restricted",
        tab: { url: "chrome://settings", title: "", allowed: false },
      }),
    );

    const root = document.getElementById("state") as HTMLElement;
    expect(root.querySelector("h2")?.textContent).toBe("Chrome doesn't allow this page");
    expect(root.querySelector(".page-card")?.textContent).toContain("chrome://settings");
    expect(root.querySelectorAll("button")).toHaveLength(0);
  });

  it("shows Scan again when no form was found and Open dashboard when there are no profiles", () => {
    const connection = { status: "connected", email: "a@b.c", tokenName: "t" } as const;
    render(edgeState({ backendUrl: "https://dash.example.com", connection, edgeKind: "no_form", tab: { url: "https://blog.acme-example.com/", title: "", allowed: true } }));
    const noForm = Array.from(document.querySelectorAll("#state button")).map((b) => b.textContent);
    expect(noForm).toEqual(["Scan again"]);

    render(edgeState({ backendUrl: "https://dash.example.com", connection, edgeKind: "no_profiles" }));
    expect(document.querySelector("#state h2")?.textContent).toBe("No profiles yet");
    expect(Array.from(document.querySelectorAll("#state button")).map((b) => b.textContent)).toEqual(["Open dashboard"]);
  });
});
