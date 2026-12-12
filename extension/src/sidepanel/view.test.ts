import { describe, expect, it } from "vitest";

import type { ConnectionState } from "../messages";
import { dotClass, getPanelView, hostOf } from "./view";

const labels = (state: ConnectionState, host: string | null = "dash.example.com") =>
  getPanelView(state, host).actions.map((a) => a.label);

describe("getPanelView", () => {
  it("disconnected offers settings", () => {
    const view = getPanelView({ status: "disconnected" }, null);
    expect(view.title).toBe("Not connected");
    expect(labels({ status: "disconnected" })).toEqual(["Open settings"]);
  });

  it("connecting has no actions", () => {
    expect(getPanelView({ status: "connecting" }, null)).toMatchObject({ title: "Connecting", actions: [] });
  });

  it("connected shows no form and who is signed in", () => {
    const view = getPanelView({ status: "connected", email: "a@b.c", tokenName: "x" }, "h");
    expect(view.title).toBe("No form on this page");
    expect(view.body).toContain("a@b.c");
    expect(view.tone).toBe("ok");
  });

  it("reconnect offers Reconnect", () => {
    expect(getPanelView({ status: "reconnect" }, null).title).toBe("Session expired");
    expect(labels({ status: "reconnect" })).toEqual(["Reconnect"]);
  });

  it("unreachable error names the host and offers retry and settings", () => {
    const state: ConnectionState = { status: "error", kind: "unreachable", message: "down" };
    expect(getPanelView(state, "dash.example.com").title).toBe("Can't reach dash.example.com");
    expect(labels(state)).toEqual(["Retry", "Open settings"]);
  });

  it("other errors use a generic title and show the message", () => {
    const view = getPanelView({ status: "error", kind: "unknown", message: "oops" }, null);
    expect(view).toMatchObject({ title: "Something went wrong", body: "oops", tone: "error" });
  });
});

describe("helpers", () => {
  it("hostOf extracts the host or null", () => {
    expect(hostOf("http://localhost:8080")).toBe("localhost:8080");
    expect(hostOf(null)).toBeNull();
    expect(hostOf("garbage")).toBeNull();
  });

  it("dotClass reflects health", () => {
    expect(dotClass({ status: "connected", email: "", tokenName: "" })).toContain("dot-ok");
    expect(dotClass({ status: "reconnect" })).toContain("dot-err");
    expect(dotClass({ status: "disconnected" })).toBe("dot");
  });
});
