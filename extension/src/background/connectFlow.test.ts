import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiError, type ApiClient } from "../api/client";
import type { ConnectResultBroadcast } from "../messages";
import { CONNECT_PENDING_TTL_MS } from "../settings";
import type { Storage } from "../storage";
import {
  buildDeviceName,
  extractConnectCode,
  handleConnectTabRemoved,
  handleConnectTabUpdate,
  type ConnectTabDeps,
  type PendingConnect,
  type PendingStore,
} from "./connectFlow";

const ORIGIN = "https://dash.example.com";
const CODE = "cx_4f9a1c-AB_z";
const DONE_URL = `${ORIGIN}/connect-extension/done?code=${CODE}`;
const TOKEN = "af_secret_token_value";
const START = 1_000_000;

function makeDeps(options: { pending?: PendingConnect | null; backendUrl?: string | null; now?: number } = {}) {
  let pendingValue: PendingConnect | null =
    options.pending === undefined
      ? { tabId: 5, origin: ORIGIN, startedAt: START, deviceName: "Chrome on Win32" }
      : options.pending;
  const pending: PendingStore = {
    get: async () => pendingValue,
    set: async (value) => {
      pendingValue = value;
    },
    clear: async () => {
      pendingValue = null;
    },
  };
  const storage = {
    load: vi.fn(async () => ({
      backendUrl: options.backendUrl === undefined ? ORIGIN : options.backendUrl,
      token: null,
      needsReconnect: false,
    })),
    saveConnection: vi.fn(async () => undefined),
  } as unknown as Storage;
  const exchangeConnectCode = vi.fn(async () => ({
    token: TOKEN,
    tokenId: "t1",
    user: { id: "u1", email: "demo@autofill.local" },
  }));
  const broadcasts: ConnectResultBroadcast[] = [];
  const deps: ConnectTabDeps = {
    storage,
    api: { exchangeConnectCode } as unknown as ApiClient,
    pending,
    closeTab: vi.fn(async () => undefined),
    broadcast: (result) => broadcasts.push(result),
    now: () => options.now ?? START + 1_000,
  };
  return { deps, pending, exchangeConnectCode, broadcasts, storage };
}

afterEach(() => vi.restoreAllMocks());

describe("extractConnectCode", () => {
  it("accepts only the done path on the pending origin with a well-formed code", () => {
    expect(extractConnectCode(DONE_URL, ORIGIN)).toBe(CODE);
    expect(extractConnectCode(`${ORIGIN}/connect-extension?code=${CODE}`, ORIGIN)).toBeNull();
    expect(extractConnectCode(`https://evil.example.com/connect-extension/done?code=${CODE}`, ORIGIN)).toBeNull();
    expect(extractConnectCode(`${ORIGIN}/connect-extension/done?code=abc`, ORIGIN)).toBeNull();
    expect(extractConnectCode(`${ORIGIN}/connect-extension/done?code=cx_a%20b`, ORIGIN)).toBeNull();
    expect(extractConnectCode(`${ORIGIN}/connect-extension/done`, ORIGIN)).toBeNull();
    expect(extractConnectCode("not a url", ORIGIN)).toBeNull();
  });
});

describe("handleConnectTabUpdate", () => {
  it("exchanges the code, saves the token, closes the tab, clears state and reports connected", async () => {
    const { deps, pending, exchangeConnectCode, broadcasts, storage } = makeDeps();
    await handleConnectTabUpdate(deps, 5, DONE_URL);
    expect(exchangeConnectCode).toHaveBeenCalledWith(ORIGIN, CODE);
    expect(storage.saveConnection).toHaveBeenCalledWith(ORIGIN, TOKEN);
    expect(deps.closeTab).toHaveBeenCalledWith(5);
    expect(await pending.get()).toBeNull();
    expect(broadcasts).toEqual([
      {
        type: "CONNECT_RESULT",
        state: { status: "connected", email: "demo@autofill.local", tokenName: "Chrome on Win32" },
      },
    ]);
  });

  it("ignores other tabs, other origins, other paths and bad codes", async () => {
    const { deps, pending, exchangeConnectCode } = makeDeps();
    await handleConnectTabUpdate(deps, 6, DONE_URL);
    await handleConnectTabUpdate(deps, 5, `https://evil.example.com/connect-extension/done?code=${CODE}`);
    await handleConnectTabUpdate(deps, 5, `${ORIGIN}/other?code=${CODE}`);
    await handleConnectTabUpdate(deps, 5, `${ORIGIN}/connect-extension/done?code=nope`);
    await handleConnectTabUpdate(deps, 5, undefined);
    expect(exchangeConnectCode).not.toHaveBeenCalled();
    expect(await pending.get()).not.toBeNull();
  });

  it("does nothing when there is no pending flow", async () => {
    const { deps, exchangeConnectCode } = makeDeps({ pending: null });
    await handleConnectTabUpdate(deps, 5, DONE_URL);
    expect(exchangeConnectCode).not.toHaveBeenCalled();
  });

  it("ignores and clears a pending flow older than five minutes", async () => {
    const { deps, pending, exchangeConnectCode } = makeDeps({ now: START + CONNECT_PENDING_TTL_MS + 1 });
    await handleConnectTabUpdate(deps, 5, DONE_URL);
    expect(exchangeConnectCode).not.toHaveBeenCalled();
    expect(await pending.get()).toBeNull();
  });

  it("does not send the code when the saved backend changed meanwhile", async () => {
    const { deps, exchangeConnectCode } = makeDeps({ backendUrl: "https://other.example.com" });
    await handleConnectTabUpdate(deps, 5, DONE_URL);
    expect(exchangeConnectCode).not.toHaveBeenCalled();
  });

  it.each([
    [new ApiError("http", "x", 400), "That approval expired. Try Connect again."],
    [new ApiError("http", "x", 429), "Too many attempts. Wait a minute and try again."],
  ])("maps %o to a message and still closes the tab", async (error, message) => {
    const { deps, exchangeConnectCode, broadcasts, storage } = makeDeps();
    exchangeConnectCode.mockRejectedValueOnce(error);
    await handleConnectTabUpdate(deps, 5, DONE_URL);
    expect(broadcasts[0]?.state).toMatchObject({ status: "error", message });
    expect(storage.saveConnection).not.toHaveBeenCalled();
    expect(deps.closeTab).toHaveBeenCalledWith(5);
  });

  it("reports a network error as unreachable", async () => {
    const { deps, exchangeConnectCode, broadcasts } = makeDeps();
    exchangeConnectCode.mockRejectedValueOnce(new ApiError("network", "Could not reach the backend."));
    await handleConnectTabUpdate(deps, 5, DONE_URL);
    expect(broadcasts[0]?.state).toMatchObject({ status: "error", kind: "unreachable" });
  });

  it("never logs the code or the token", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const ok = makeDeps();
    vi.mocked(ok.deps.closeTab).mockRejectedValueOnce(new Error(`${CODE} ${TOKEN}`));
    await handleConnectTabUpdate(ok.deps, 5, DONE_URL);
    const failing = makeDeps();
    failing.exchangeConnectCode.mockRejectedValueOnce(new Error(`${CODE} ${TOKEN}`));
    await handleConnectTabUpdate(failing.deps, 5, DONE_URL);
    const logged = JSON.stringify([...warn.mock.calls, ...error.mock.calls]);
    expect(logged).not.toContain(CODE);
    expect(logged).not.toContain(TOKEN);
    expect(JSON.stringify([...ok.broadcasts, ...failing.broadcasts])).not.toContain(TOKEN);
  });
});

describe("handleConnectTabRemoved", () => {
  it("clears pending and asks the pages to re-read status when the pending tab closes", async () => {
    const { deps, pending, broadcasts } = makeDeps();
    await handleConnectTabRemoved(deps, 5);
    expect(await pending.get()).toBeNull();
    expect(broadcasts).toEqual([{ type: "CONNECT_RESULT", state: null }]);
  });

  it("leaves pending alone when another tab closes", async () => {
    const { deps, pending, broadcasts } = makeDeps();
    await handleConnectTabRemoved(deps, 9);
    expect(await pending.get()).not.toBeNull();
    expect(broadcasts).toEqual([]);
  });
});

describe("buildDeviceName", () => {
  it("uses the user agent data platform and caps the length", () => {
    expect(buildDeviceName({ userAgentData: { platform: "Windows" }, platform: "Win32" } as never)).toBe(
      "Chrome on Windows",
    );
    expect(buildDeviceName({ platform: "x".repeat(300) } as never)).toHaveLength(100);
    expect(buildDeviceName({ platform: "" } as never)).toBe("Chrome on this device");
  });
});
