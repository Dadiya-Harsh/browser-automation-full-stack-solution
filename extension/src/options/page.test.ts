// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import HTML from "./options.html?raw";

const BODY = /<body>([\s\S]*)<\/body>/.exec(HTML)?.[1]?.replace(/<script[\s\S]*?<\/script>/, "") ?? "";

type Chrome = {
  runtime: { sendMessage: ReturnType<typeof vi.fn>; onMessage: { addListener: ReturnType<typeof vi.fn> } };
  permissions: { request: ReturnType<typeof vi.fn> };
};

async function load(backendUrl: string | null) {
  document.body.innerHTML = BODY;
  const sendMessage = vi.fn(async (message: { type: string }) => {
    if (message.type === "CONNECT_VIA_DASHBOARD") {
      return { type: "CONNECT_STARTED" };
    }
    return { type: "STATE", state: { status: "disconnected" }, backendUrl };
  });
  const chromeStub: Chrome = {
    runtime: { sendMessage, onMessage: { addListener: vi.fn() } },
    permissions: { request: vi.fn(async () => true) },
  };
  vi.stubGlobal("chrome", chromeStub);
  vi.resetModules();
  await import("./main");
  await vi.waitFor(() => expect(sendMessage).toHaveBeenCalled());
  await Promise.resolve();
  return chromeStub;
}

const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

beforeEach(() => {
  vi.spyOn(window, "matchMedia").mockImplementation(
    () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as never,
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("options page sign in", () => {
  it("shows Connect with its hint and hides the token box by default", async () => {
    await load("https://dash.example.com");
    expect(byId("connect-button").textContent).toContain("Connect");
    expect(document.body.textContent).toContain("Opens your dashboard to approve this browser.");
    expect(byId("token-form").hidden).toBe(true);
    expect(byId<HTMLButtonElement>("connect-button").disabled).toBe(false);
    expect(document.body.textContent).toContain("Settings → Access tokens.");
  });

  it("disables Connect with a hint when no backend URL is saved", async () => {
    await load(null);
    expect(byId<HTMLButtonElement>("connect-button").disabled).toBe(true);
    expect(byId("connect-error").textContent).toBe("Save the backend URL first.");
  });

  it("reveals and hides the token box with the Paste a token link", async () => {
    await load("https://dash.example.com");
    const toggle = byId<HTMLButtonElement>("token-toggle");
    toggle.click();
    expect(byId("token-form").hidden).toBe(false);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    toggle.click();
    expect(byId("token-form").hidden).toBe(true);
    expect(toggle.textContent?.trim()).toBe("Paste a token instead");
  });

  it("requests the backend origin from the click, then starts the dashboard flow", async () => {
    const chromeStub = await load("https://dash.example.com");
    byId<HTMLButtonElement>("connect-button").click();
    await vi.waitFor(() =>
      expect(chromeStub.runtime.sendMessage).toHaveBeenCalledWith({ type: "CONNECT_VIA_DASHBOARD" }),
    );
    expect(chromeStub.permissions.request).toHaveBeenCalledWith({ origins: ["https://dash.example.com/*"] });
  });

  it("does not start the flow when the permission is refused", async () => {
    const chromeStub = await load("https://dash.example.com");
    chromeStub.permissions.request.mockResolvedValueOnce(false);
    byId<HTMLButtonElement>("connect-button").click();
    await vi.waitFor(() => expect(byId("connect-error").textContent).toContain("Allow access"));
    expect(chromeStub.runtime.sendMessage).not.toHaveBeenCalledWith({ type: "CONNECT_VIA_DASHBOARD" });
  });
});
