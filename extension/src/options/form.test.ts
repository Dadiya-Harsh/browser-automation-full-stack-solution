import { describe, expect, it } from "vitest";

import { getStatusView } from "./form";

describe("getStatusView", () => {
  it("shows who is connected and allows disconnect", () => {
    expect(getStatusView({ status: "connected", email: "a@b.c", tokenName: "t" })).toEqual({
      text: "Connected as a@b.c",
      tone: "ok",
      canDisconnect: true,
    });
  });

  it("shows not connected without disconnect", () => {
    expect(getStatusView({ status: "disconnected" })).toMatchObject({ text: "Not connected", canDisconnect: false });
  });

  it("shows revoked token as an error", () => {
    expect(getStatusView({ status: "reconnect" })).toMatchObject({ tone: "error" });
  });

  it("shows the error message", () => {
    expect(getStatusView({ status: "error", kind: "unreachable", message: "Can't reach it" })).toMatchObject({
      text: "Can't reach it",
      tone: "error",
    });
  });

  it("shows connecting", () => {
    expect(getStatusView({ status: "connecting" }).tone).toBe("neutral");
  });
});
