import { describe, expect, it } from "vitest";

import { createStorage } from "./storage";

function fakeArea(initial: Record<string, unknown> = {}) {
  const data = { ...initial };
  const area = {
    get: async (keys: string[]) => Object.fromEntries(keys.filter((k) => k in data).map((k) => [k, data[k]])),
    set: async (items: Record<string, unknown>) => void Object.assign(data, items),
    remove: async (key: string) => void delete data[key],
  };
  return { area: area as unknown as chrome.storage.StorageArea, data };
}

describe("storage", () => {
  it("loads defaults when nothing is stored", async () => {
    const { area } = fakeArea();
    expect(await createStorage(area).load()).toEqual({ backendUrl: null, token: null, needsReconnect: false });
  });

  it("saves and loads a connection", async () => {
    const { area } = fakeArea({ needsReconnect: true });
    const storage = createStorage(area);
    await storage.saveConnection("http://localhost:8080", "tok");
    expect(await storage.load()).toEqual({ backendUrl: "http://localhost:8080", token: "tok", needsReconnect: false });
  });

  it("saves only the URL and leaves the token alone", async () => {
    const { area } = fakeArea({ token: "tok" });
    const storage = createStorage(area);
    await storage.saveBackendUrl("https://dash.example.com");
    expect(await storage.load()).toMatchObject({ backendUrl: "https://dash.example.com", token: "tok" });
  });

  it("clears the token, keeps the URL and records the reconnect flag", async () => {
    const { area } = fakeArea({ backendUrl: "http://x", token: "tok" });
    const storage = createStorage(area);
    await storage.clearToken(true);
    expect(await storage.load()).toEqual({ backendUrl: "http://x", token: null, needsReconnect: true });
  });

  it("treats an empty token as missing", async () => {
    const { area } = fakeArea({ token: "" });
    expect((await createStorage(area).load()).token).toBeNull();
  });
});
