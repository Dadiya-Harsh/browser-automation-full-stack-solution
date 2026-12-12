import { describe, expect, it, vi } from "vitest";

import { connectFromPanel } from "./connect";

describe("connectFromPanel", () => {
  it("opens settings when no backend URL is saved", async () => {
    const startConnect = vi.fn();
    const openOptions = vi.fn();
    await connectFromPanel(null, { startConnect, openOptions });
    expect(startConnect).not.toHaveBeenCalled();
    expect(openOptions).toHaveBeenCalledOnce();
  });

  it("starts the dashboard flow when a URL is saved", async () => {
    const startConnect = vi.fn(async () => ({ type: "CONNECT_STARTED" as const }));
    const openOptions = vi.fn();
    await connectFromPanel("https://dash.example.com", { startConnect, openOptions });
    expect(startConnect).toHaveBeenCalledOnce();
    expect(openOptions).not.toHaveBeenCalled();
  });

  it("falls back to settings when the flow cannot start", async () => {
    const startConnect = vi.fn(async () => ({
      type: "CONNECT_FAILED" as const,
      kind: "permission" as const,
      message: "x",
    }));
    const openOptions = vi.fn();
    await connectFromPanel("https://dash.example.com", { startConnect, openOptions });
    expect(openOptions).toHaveBeenCalledOnce();
  });
});
