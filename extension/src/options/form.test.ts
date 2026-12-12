import { describe, expect, it } from "vitest";

import { getStatusView, hostOf } from "./form";

describe("getStatusView", () => {
  it("shows who is connected and offers Disconnect", () => {
    expect(getStatusView({ status: "connected", email: "a@b.c", tokenName: "t" })).toEqual({
      title: "Connected as a@b.c",
      detail: null,
      tone: "ok",
      action: "disconnect",
    });
  });

  it("shows not connected with no button", () => {
    expect(getStatusView({ status: "disconnected" })).toMatchObject({
      title: "Not connected",
      tone: "neutral",
      action: null,
    });
  });

  it("shows a revoked token with a Reconnect button", () => {
    expect(getStatusView({ status: "reconnect" })).toEqual({
      title: "Token revoked",
      detail: "This browser was removed from your dashboard.",
      tone: "error",
      action: "reconnect",
    });
  });

  it("shows an unreachable backend with Try again", () => {
    expect(getStatusView({ status: "error", kind: "unreachable", message: "x" })).toEqual({
      title: "Can't reach this URL",
      detail: "Check the address and that the backend is running.",
      tone: "error",
      action: "retry",
    });
  });

  it("shows other errors by their message with no button", () => {
    expect(getStatusView({ status: "error", kind: "invalid_token", message: "That token was not accepted." })).toMatchObject({
      title: "That token was not accepted.",
      tone: "error",
      action: null,
    });
  });

  it("shows connecting as neutral", () => {
    expect(getStatusView({ status: "connecting" }).tone).toBe("neutral");
  });
});

describe("hostOf", () => {
  it("returns the host for the permission banner", () => {
    expect(hostOf("https://dash.example.com")).toBe("dash.example.com");
    expect(hostOf("http://localhost:8080")).toBe("localhost:8080");
  });
});
