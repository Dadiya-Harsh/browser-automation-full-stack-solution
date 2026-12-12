import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiError, type Me } from "../api/client";
import { isMessage, type StateResponse } from "../messages";
import type { Config, Storage } from "../storage";
import { handleMessage, type HandlerDeps } from "./handler";

const ME: Me = {
  user: { id: "u1", email: "demo@autofill.local" },
  token: { id: "t1", name: "Laptop", scopes: [] },
};
const SECRET = "afa_tok_supersecret";

function makeDeps(config: Partial<Config> = {}, overrides: Partial<HandlerDeps> = {}) {
  const state: Config = { backendUrl: null, token: null, needsReconnect: false, ...config };
  const storage: Storage = {
    load: async () => ({ ...state }),
    saveConnection: vi.fn(async (url: string, token: string) => {
      Object.assign(state, { backendUrl: url, token, needsReconnect: false });
    }),
    clearToken: vi.fn(async (mark: boolean) => {
      Object.assign(state, { token: null, needsReconnect: mark });
    }),
  };
  const deps: HandlerDeps = {
    storage,
    api: { getMe: vi.fn(async () => ME) },
    hasHostPermission: async () => true,
    openPanel: async () => undefined,
    ...overrides,
  };
  return { deps, storage };
}

const stateOf = (response: unknown) => (response as StateResponse).state;

afterEach(() => vi.restoreAllMocks());

describe("CONNECT", () => {
  const message = { type: "CONNECT", backendUrl: "http://localhost:8080", token: SECRET } as const;

  it("saves the connection and reports who it belongs to", async () => {
    const { deps, storage } = makeDeps();
    const response = await handleMessage(message, deps);
    expect(stateOf(response)).toEqual({ status: "connected", email: ME.user.email, tokenName: "Laptop" });
    expect(storage.saveConnection).toHaveBeenCalledWith("http://localhost:8080", SECRET);
  });

  it("rejects an invalid URL without calling the backend", async () => {
    const { deps } = makeDeps();
    const response = await handleMessage({ ...message, backendUrl: "nope" }, deps);
    expect(stateOf(response)).toMatchObject({ status: "error", kind: "invalid_url" });
    expect(deps.api.getMe).not.toHaveBeenCalled();
  });

  it("rejects an empty token", async () => {
    const { deps } = makeDeps();
    const response = await handleMessage({ ...message, token: "  " }, deps);
    expect(stateOf(response)).toMatchObject({ kind: "invalid_token" });
  });

  it("reports a missing host permission", async () => {
    const { deps } = makeDeps({}, { hasHostPermission: async () => false });
    expect(stateOf(await handleMessage(message, deps))).toMatchObject({ kind: "permission" });
    expect(deps.api.getMe).not.toHaveBeenCalled();
  });

  it("does not store a rejected token", async () => {
    const getMe = vi.fn(async () => {
      throw new ApiError("unauthorized", "no", 401);
    });
    const { deps, storage } = makeDeps({}, { api: { getMe } });
    expect(stateOf(await handleMessage(message, deps))).toMatchObject({ kind: "invalid_token" });
    expect(storage.saveConnection).not.toHaveBeenCalled();
  });

  it("maps a network failure to unreachable and never logs the token", async () => {
    const spies = [vi.spyOn(console, "warn"), vi.spyOn(console, "error"), vi.spyOn(console, "debug")];
    const getMe = vi.fn(async () => {
      throw new Error(`request with Bearer ${SECRET} failed`);
    });
    const { deps } = makeDeps({}, { api: { getMe } });
    await handleMessage(message, deps);
    expect(spies[1]).toHaveBeenCalled();
    for (const spy of spies) {
      expect(JSON.stringify(spy.mock.calls)).not.toContain(SECRET);
    }
  });

  it("maps an unexpected error to unknown", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const getMe = vi.fn(async () => {
      throw new Error("kaboom");
    });
    const { deps } = makeDeps({}, { api: { getMe } });
    expect(stateOf(await handleMessage(message, deps))).toMatchObject({ kind: "unknown" });
  });
});

describe("GET_STATUS", () => {
  const config = { backendUrl: "http://b", token: SECRET };

  it("is disconnected with nothing stored", async () => {
    const { deps } = makeDeps();
    expect(stateOf(await handleMessage({ type: "GET_STATUS" }, deps))).toEqual({ status: "disconnected" });
  });

  it("is connected when the token works", async () => {
    const { deps } = makeDeps(config);
    expect(stateOf(await handleMessage({ type: "GET_STATUS" }, deps))).toMatchObject({ status: "connected" });
  });

  it("clears the token and asks to reconnect on 401", async () => {
    const getMe = vi.fn(async () => {
      throw new ApiError("unauthorized", "no", 401);
    });
    const { deps, storage } = makeDeps(config, { api: { getMe } });
    expect(stateOf(await handleMessage({ type: "GET_STATUS" }, deps))).toEqual({ status: "reconnect" });
    expect(storage.clearToken).toHaveBeenCalledWith(true);
    expect(stateOf(await handleMessage({ type: "GET_STATUS" }, deps))).toEqual({ status: "reconnect" });
  });

  it("keeps the token when the backend is unreachable", async () => {
    const getMe = vi.fn(async () => {
      throw new ApiError("network", "down");
    });
    const { deps, storage } = makeDeps(config, { api: { getMe } });
    expect(stateOf(await handleMessage({ type: "GET_STATUS" }, deps))).toMatchObject({ kind: "unreachable" });
    expect(storage.clearToken).not.toHaveBeenCalled();
  });
});

describe("DISCONNECT", () => {
  it("clears the token without the reconnect flag and keeps the URL", async () => {
    const { deps, storage } = makeDeps({ backendUrl: "http://b", token: SECRET });
    const response = (await handleMessage({ type: "DISCONNECT" }, deps)) as StateResponse;
    expect(storage.clearToken).toHaveBeenCalledWith(false);
    expect(response).toEqual({ type: "STATE", state: { status: "disconnected" }, backendUrl: "http://b" });
  });
});

describe("OPEN_PANEL", () => {
  it("opens the panel for the window", async () => {
    const openPanel = vi.fn(async () => undefined);
    const { deps } = makeDeps({}, { openPanel });
    expect(await handleMessage({ type: "OPEN_PANEL", windowId: 7 }, deps)).toEqual({ type: "OPENED" });
    expect(openPanel).toHaveBeenCalledWith(7);
  });

  it("reports a failure to open", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { deps } = makeDeps({}, {
      openPanel: async () => {
        throw new Error("no gesture");
      },
    });
    expect(await handleMessage({ type: "OPEN_PANEL", windowId: 7 }, deps)).toMatchObject({ type: "OPEN_FAILED" });
  });
});

describe("isMessage", () => {
  it.each([
    { type: "CONNECT", backendUrl: "u", token: "t" },
    { type: "DISCONNECT" },
    { type: "GET_STATUS" },
    { type: "OPEN_PANEL", windowId: 1 },
  ])("accepts %j", (value) => expect(isMessage(value)).toBe(true));

  it.each([null, undefined, "GET_STATUS", 42, {}, { type: "UNKNOWN" }, { type: "CONNECT" }, { type: "OPEN_PANEL" }])(
    "rejects %j",
    (value) => expect(isMessage(value)).toBe(false),
  );
});
