import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiError, type ApiClient, type Me } from "../api/client";
import { isMessage, type FillResponse, type ScanAndMapResponse, type StateResponse } from "../messages";
import type { Config, Storage } from "../storage";
import type { ContentMessage, MapResponse, ScanResult, ScannedField } from "../types/forms";
import type { ConnectStartDeps, PendingConnect, PendingStore } from "./connectFlow";
import { handleMessage, type HandlerDeps } from "./handler";
import { evaluateTabUrl, type TabBridge } from "./tabBridge";

const ME: Me = {
  user: { id: "u1", email: "demo@autofill.local" },
  token: { id: "t1", name: "Laptop", scopes: [] },
};
const SECRET = "afa_tok_supersecret";

const FIELDS: ScannedField[] = [
  {
    fieldId: "af-1",
    tag: "input",
    type: "text",
    name: "fullName",
    id: "full-name",
    label: "Full name",
    placeholder: null,
    ariaLabel: null,
    required: true,
    section: "Personal",
    options: null,
    currentValue: "",
  },
  {
    fieldId: "af-2",
    tag: "input",
    type: "password",
    name: "secret",
    id: "secret",
    label: "Password",
    placeholder: null,
    ariaLabel: null,
    required: false,
    section: "Personal",
    options: null,
    currentValue: "",
  },
  {
    fieldId: "af-3",
    tag: "input",
    type: "file",
    name: "resume",
    id: "resume",
    label: "Resume",
    placeholder: null,
    ariaLabel: null,
    required: false,
    section: "Docs",
    options: null,
    currentValue: "",
  },
];

const SCAN: ScanResult = {
  page: { url: "https://hire.acme-example.com/candidates/new", title: "Add Candidate", formHeading: "Personal" },
  fields: FIELDS,
};

const MAP: MapResponse = {
  mappingId: "m1",
  source: { type: "profile", id: "p1", name: "Rahul Shah" },
  summary: { total: 3, matched: 2, lowConfidence: 0, noMatch: 1 },
  fields: [
    {
      fieldId: "af-1",
      value: "Rahul Shah",
      displayValue: "Rahul Shah",
      sourceKey: "full_name",
      confidence: "high",
      method: "rule",
      note: null,
    },
    {
      fieldId: "af-2",
      value: null,
      displayValue: null,
      sourceKey: null,
      confidence: "none",
      method: "rule",
      note: null,
    },
    {
      fieldId: "af-3",
      value: { documentId: "d1", filename: "resume.pdf" },
      displayValue: "resume.pdf",
      sourceKey: "files.resume",
      confidence: "high",
      method: "rule",
      note: null,
    },
  ],
  ai: { used: false, provider: null, model: null, cached: false },
};

function makeDeps(
  config: Partial<Config> = {},
  overrides: {
    api?: Partial<ApiClient>;
    tabBridge?: Partial<TabBridge>;
    hasHostPermission?: (pattern: string) => Promise<boolean>;
    openPanel?: (windowId: number) => Promise<void>;
  } = {},
) {
  const state: Config = { backendUrl: null, token: null, needsReconnect: false, ...config };
  const storage: Storage = {
    load: async () => ({ ...state }),
    saveBackendUrl: vi.fn(async (url: string) => {
      Object.assign(state, { backendUrl: url });
    }),
    saveConnection: vi.fn(async (url: string, token: string) => {
      Object.assign(state, { backendUrl: url, token, needsReconnect: false });
    }),
    clearToken: vi.fn(async (mark: boolean) => {
      Object.assign(state, { token: null, needsReconnect: mark });
    }),
  };
  const api: ApiClient = {
    getMe: vi.fn(async () => ME),
    exchangeConnectCode: vi.fn(async () => ({ token: SECRET, tokenId: "t1", user: ME.user })),
    getProfiles: vi.fn(async () => [{ id: "p1", name: "Rahul", type: "candidate", fieldCount: 10, lastUsedAt: null }]),
    getDocuments: vi.fn(async () => [
      {
        id: "d1",
        filename: "resume.pdf",
        mimeType: "application/pdf",
        profileTypeHint: "candidate",
        fieldCount: 8,
        createdAt: "2026-12-10T16:00:00Z",
      },
    ]),
    mapForm: vi.fn(async () => MAP),
    saveMappings: vi.fn(async (_base, _tok, mappingId) => ({
      mappingId,
      summary: { filled: 2, failed: 0, skipped: 1, edited: 0 },
    })),
    fetchDocumentFile: vi.fn(async (_base, _tok, documentId) => ({
      documentId,
      filename: "resume.pdf",
      mimeType: "application/pdf",
      base64Data: "JVBERg==",
    })),
    ...overrides.api,
  };
  const tabBridge: TabBridge = {
    getActiveTab: vi.fn(async () => ({
      id: 42,
      url: "https://hire.acme-example.com/candidates/new",
      title: "Add Candidate",
      allowed: true,
    })),
    injectContentScript: vi.fn(async () => undefined),
    sendToTab: vi.fn(async (_tabId: number, msg: ContentMessage) => {
      if (msg.type === "CONTENT_SCAN") {
        return { ok: true as const, scan: SCAN };
      }
      if (msg.type === "CONTENT_FILL") {
        return {
          ok: true as const,
          results: msg.targets.map((t) => ({
            fieldId: t.fieldId,
            finalValue: t.value,
            edited: false,
            result: "filled" as const,
            error: null,
          })),
        };
      }
      return { ok: true as const };
    }),
    ...overrides.tabBridge,
  };
  const hasHostPermission = overrides.hasHostPermission ?? (async () => true);
  let pendingValue: PendingConnect | null = null;
  const pending: PendingStore = {
    get: async () => pendingValue,
    set: vi.fn(async (value: PendingConnect) => {
      pendingValue = value;
    }),
    clear: async () => {
      pendingValue = null;
    },
  };
  const connect: ConnectStartDeps = {
    storage,
    pending,
    hasHostPermission,
    openTab: vi.fn(async () => 77),
    deviceName: () => "Chrome on Win32",
    now: () => 1_000,
  };
  const deps: HandlerDeps = {
    storage,
    api,
    tabBridge,
    hasHostPermission,
    openPanel: overrides.openPanel ?? (async () => undefined),
    connect,
  };
  return { deps, storage, api, tabBridge, connect, pending };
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

describe("SAVE_BACKEND_URL", () => {
  it("stores the origin and reports not connected when there is no token", async () => {
    const { deps, storage } = makeDeps();
    const response = (await handleMessage(
      { type: "SAVE_BACKEND_URL", backendUrl: "https://dash.example.com/path" },
      deps,
    )) as StateResponse;
    expect(storage.saveBackendUrl).toHaveBeenCalledWith("https://dash.example.com");
    expect(response.state).toEqual({ status: "disconnected" });
    expect(response.backendUrl).toBe("https://dash.example.com");
  });

  it("drops the saved token when the origin changes so it never reaches another host", async () => {
    const { deps, storage, api } = makeDeps({ backendUrl: "https://old.example.com", token: SECRET });
    await handleMessage({ type: "SAVE_BACKEND_URL", backendUrl: "https://new.example.com" }, deps);
    expect(storage.clearToken).toHaveBeenCalledWith(false);
    expect(api.getMe).not.toHaveBeenCalled();
  });

  it("keeps the token when the same origin is saved again", async () => {
    const { deps, storage } = makeDeps({ backendUrl: "https://dash.example.com", token: SECRET });
    const response = (await handleMessage(
      { type: "SAVE_BACKEND_URL", backendUrl: "https://dash.example.com" },
      deps,
    )) as StateResponse;
    expect(storage.clearToken).not.toHaveBeenCalled();
    expect(response.state.status).toBe("connected");
  });

  it("rejects plain http for a remote host", async () => {
    const { deps, storage } = makeDeps();
    const response = (await handleMessage(
      { type: "SAVE_BACKEND_URL", backendUrl: "http://dash.example.com" },
      deps,
    )) as StateResponse;
    expect(response.state).toMatchObject({ status: "error", kind: "invalid_url" });
    expect(storage.saveBackendUrl).not.toHaveBeenCalled();
  });
});

describe("GET_STATUS", () => {
  const config = { backendUrl: "http://localhost:8080", token: SECRET };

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

describe("DISCONNECT & OPEN_PANEL", () => {
  it("clears the token without the reconnect flag and keeps the URL", async () => {
    const { deps, storage } = makeDeps({ backendUrl: "http://localhost:8080", token: SECRET });
    const response = (await handleMessage({ type: "DISCONNECT" }, deps)) as StateResponse;
    expect(storage.clearToken).toHaveBeenCalledWith(false);
    expect(response).toEqual({
      type: "STATE",
      state: { status: "disconnected" },
      backendUrl: "http://localhost:8080",
    });
  });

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

describe("evaluateTabUrl & GET_ACTIVE_TAB", () => {
  it.each([
    "chrome://settings",
    "chrome-extension://abc/options.html",
    "about:blank",
    "edge://settings",
    "https://chrome.google.com/webstore/detail/xyz",
    "https://chromewebstore.google.com/detail/xyz",
  ])("blocks restricted URL %s", (url) => {
    expect(evaluateTabUrl(url).allowed).toBe(false);
  });

  it.each([
    "https://hire.acme-example.com/candidates/new",
    "http://localhost:3000/form",
    "file:///Users/demo/form.html",
  ])("allows normal page URL %s", (url) => {
    expect(evaluateTabUrl(url)).toEqual({ url, allowed: true });
  });

  it("blocks empty or missing tab URLs", () => {
    expect(evaluateTabUrl(undefined)).toMatchObject({ url: null, allowed: false });
    expect(evaluateTabUrl("")).toMatchObject({ url: null, allowed: false });
  });

  it("returns active tab details", async () => {
    const { deps } = makeDeps();
    expect(await handleMessage({ type: "GET_ACTIVE_TAB" }, deps)).toEqual({
      type: "ACTIVE_TAB",
      url: "https://hire.acme-example.com/candidates/new",
      title: "Add Candidate",
      allowed: true,
    });
  });
});

describe("GET_SOURCES", () => {
  const config = { backendUrl: "http://localhost:8080", token: SECRET };

  it("loads profiles and documents", async () => {
    const { deps } = makeDeps(config);
    const res = await handleMessage({ type: "GET_SOURCES" }, deps);
    expect(res).toMatchObject({
      type: "SOURCES",
      profiles: [{ id: "p1" }],
      documents: [{ id: "d1" }],
    });
  });

  it("clears token and returns reconnect on 401", async () => {
    const { deps, storage } = makeDeps(config, {
      api: {
        getProfiles: vi.fn(async () => {
          throw new ApiError("unauthorized", "bad", 401);
        }),
      },
    });
    const res = await handleMessage({ type: "GET_SOURCES" }, deps);
    expect(res).toMatchObject({ type: "SOURCES_ERROR", kind: "reconnect" });
    expect(storage.clearToken).toHaveBeenCalledWith(true);
  });
});

describe("SCAN_AND_MAP", () => {
  const config = { backendUrl: "http://localhost:8080", token: SECRET };

  it("injects content.js, scans, maps with profile, and sends review overlays", async () => {
    const { deps, api, tabBridge } = makeDeps(config);
    const res = (await handleMessage(
      { type: "SCAN_AND_MAP", sourceType: "profile", sourceId: "p1" },
      deps,
    )) as ScanAndMapResponse;
    expect(tabBridge.injectContentScript).toHaveBeenCalledWith(42);
    expect(tabBridge.sendToTab).toHaveBeenCalledWith(42, { type: "CONTENT_SCAN" });
    expect(api.mapForm).toHaveBeenCalledWith("http://localhost:8080", SECRET, {
      profileId: "p1",
      documentId: null,
      page: SCAN.page,
      fields: SCAN.fields,
    });
    expect(tabBridge.sendToTab).toHaveBeenCalledWith(42, {
      type: "CONTENT_SHOW_REVIEW_OVERLAYS",
      items: [
        { fieldId: "af-1", index: 1, included: true },
        { fieldId: "af-2", index: 2, included: false },
        { fieldId: "af-3", index: 3, included: true },
      ],
      hoveredFieldId: null,
    });
    expect(res).toEqual({ type: "SCAN_RESULT", tabId: 42, scan: SCAN, map: MAP });
  });

  it("maps with documentId when sourceType is document", async () => {
    const { deps, api } = makeDeps(config);
    await handleMessage({ type: "SCAN_AND_MAP", sourceType: "document", sourceId: "d1" }, deps);
    expect(api.mapForm).toHaveBeenCalledWith(
      "http://localhost:8080",
      SECRET,
      expect.objectContaining({ profileId: null, documentId: "d1" }),
    );
  });

  it("returns SCAN_NO_FORM when zero fields are found", async () => {
    const { deps, api } = makeDeps(config, {
      tabBridge: {
        sendToTab: vi.fn(async () => ({ ok: true as const, scan: { page: SCAN.page, fields: [] } })),
      },
    });
    const res = await handleMessage({ type: "SCAN_AND_MAP", sourceType: "profile", sourceId: "p1" }, deps);
    expect(res).toEqual({ type: "SCAN_NO_FORM", page: SCAN.page });
    expect(api.mapForm).not.toHaveBeenCalled();
  });

  it("returns restricted error when active tab is not allowed", async () => {
    const { deps, tabBridge } = makeDeps(config, {
      tabBridge: {
        getActiveTab: vi.fn(async () => ({
          id: 42,
          url: "chrome://settings",
          title: "Settings",
          allowed: false,
          reason: "Restricted",
        })),
      },
    });
    const res = await handleMessage({ type: "SCAN_AND_MAP", sourceType: "profile", sourceId: "p1" }, deps);
    expect(res).toEqual({ type: "SCAN_ERROR", kind: "restricted", message: "Restricted" });
    expect(tabBridge.injectContentScript).not.toHaveBeenCalled();
  });

  it("clears token and returns reconnect when mapForm responds 401", async () => {
    const { deps, storage } = makeDeps(config, {
      api: {
        mapForm: vi.fn(async () => {
          throw new ApiError("unauthorized", "bad", 401);
        }),
      },
    });
    const res = await handleMessage({ type: "SCAN_AND_MAP", sourceType: "profile", sourceId: "p1" }, deps);
    expect(res).toMatchObject({ type: "SCAN_ERROR", kind: "reconnect" });
    expect(storage.clearToken).toHaveBeenCalledWith(true);
  });

  it("returns unreachable when mapForm fails with network error", async () => {
    const { deps } = makeDeps(config, {
      api: {
        mapForm: vi.fn(async () => {
          throw new ApiError("network", "offline");
        }),
      },
    });
    const res = await handleMessage({ type: "SCAN_AND_MAP", sourceType: "profile", sourceId: "p1" }, deps);
    expect(res).toMatchObject({ type: "SCAN_ERROR", kind: "unreachable", message: "offline" });
  });

  it("maps restricted script injection errors to restricted", async () => {
    const { deps } = makeDeps(config, {
      tabBridge: {
        injectContentScript: vi.fn(async () => {
          throw new Error("Cannot access contents of url");
        }),
      },
    });
    const res = await handleMessage({ type: "SCAN_AND_MAP", sourceType: "profile", sourceId: "p1" }, deps);
    expect(res).toMatchObject({ type: "SCAN_ERROR", kind: "restricted" });
  });
});

describe("FILL_FIELDS, HOVER_FIELD & CLEAR_OVERLAYS", () => {
  const config = { backendUrl: "http://localhost:8080", token: SECRET };
  const scannedUrl = SCAN.page.url;

  it("fetches files in background, fills page, shows result overlays, and nulls password values in log", async () => {
    const { deps, api, tabBridge } = makeDeps(config);
    const res = (await handleMessage(
      {
        type: "FILL_FIELDS",
        mappingId: "m1",
        source: { type: "profile", id: "p1", name: "Rahul" },
        expectedTabId: 42,
        expectedUrl: scannedUrl,
        targets: [
          { fieldId: "af-1", type: "text", value: "Rahul Shah", originalValue: "Rahul Shah" },
          { fieldId: "af-2", type: "password", value: "super-secret-pw", originalValue: null },
          {
            fieldId: "af-3",
            type: "file",
            value: { documentId: "d1", filename: "resume.pdf" },
            originalValue: { documentId: "d1", filename: "resume.pdf" },
          },
        ],
        fieldsMeta: FIELDS,
      },
      deps,
    )) as FillResponse;

    expect(api.fetchDocumentFile).toHaveBeenCalledWith("http://localhost:8080", SECRET, "d1");
    expect(tabBridge.sendToTab).toHaveBeenCalledWith(42, {
      type: "CONTENT_FILL",
      targets: [
        { fieldId: "af-1", type: "text", value: "Rahul Shah", dateFormatHint: null, file: null },
        { fieldId: "af-2", type: "password", value: "super-secret-pw", dateFormatHint: null, file: null },
        {
          fieldId: "af-3",
          type: "file",
          value: { documentId: "d1", filename: "resume.pdf" },
          dateFormatHint: null,
          file: { documentId: "d1", filename: "resume.pdf", mimeType: "application/pdf", base64Data: "JVBERg==" },
        },
      ],
    });
    expect(api.saveMappings).toHaveBeenCalledWith("http://localhost:8080", SECRET, "m1", [
      { fieldId: "af-1", finalValue: "Rahul Shah", edited: false, result: "filled", error: null },
      { fieldId: "af-2", finalValue: null, edited: true, result: "filled", error: null },
      {
        fieldId: "af-3",
        finalValue: { documentId: "d1", filename: "resume.pdf" },
        edited: false,
        result: "filled",
        error: null,
      },
    ]);
    expect(res).toEqual({
      type: "FILL_RESULT",
      savedToLog: true,
      summary: { filled: 3, failed: 0, skipped: 0, edited: 1 },
      results: [
        { fieldId: "af-1", finalValue: "Rahul Shah", edited: false, result: "filled", error: null },
        { fieldId: "af-2", finalValue: null, edited: true, result: "filled", error: null },
        {
          fieldId: "af-3",
          finalValue: { documentId: "d1", filename: "resume.pdf" },
          edited: false,
          result: "filled",
          error: null,
        },
      ],
    });
  });

  it("handles fetchDocumentFile 401 by clearing token and returning reconnect", async () => {
    const { deps, storage, tabBridge } = makeDeps(config, {
      api: {
        fetchDocumentFile: vi.fn(async () => {
          throw new ApiError("unauthorized", "expired", 401);
        }),
      },
    });
    const res = await handleMessage(
      {
        type: "FILL_FIELDS",
        mappingId: "m1",
        source: { type: "profile", id: "p1", name: "Rahul" },
        expectedTabId: 42,
        expectedUrl: scannedUrl,
        targets: [
          {
            fieldId: "af-3",
            type: "file",
            value: { documentId: "d1", filename: "resume.pdf" },
            originalValue: { documentId: "d1", filename: "resume.pdf" },
          },
        ],
        fieldsMeta: [FIELDS[2]!],
      },
      deps,
    );
    expect(res).toMatchObject({ type: "FILL_ERROR", kind: "reconnect" });
    expect(storage.clearToken).toHaveBeenCalledWith(true);
    expect(tabBridge.sendToTab).not.toHaveBeenCalled();
  });

  it("handles fetchDocumentFile 403 by failing only that file field while filling others", async () => {
    const { deps } = makeDeps(config, {
      api: {
        fetchDocumentFile: vi.fn(async () => {
          throw new ApiError("http", "Forbidden file", 403);
        }),
      },
    });
    const res = (await handleMessage(
      {
        type: "FILL_FIELDS",
        mappingId: "m1",
        source: { type: "profile", id: "p1", name: "Rahul" },
        expectedTabId: 42,
        expectedUrl: scannedUrl,
        targets: [
          { fieldId: "af-1", type: "text", value: "Rahul Shah", originalValue: "Rahul Shah" },
          {
            fieldId: "af-3",
            type: "file",
            value: { documentId: "d1", filename: "resume.pdf" },
            originalValue: { documentId: "d1", filename: "resume.pdf" },
          },
        ],
        fieldsMeta: [FIELDS[0]!, FIELDS[2]!],
      },
      deps,
    )) as FillResponse;
    expect(res).toMatchObject({
      type: "FILL_RESULT",
      summary: { filled: 1, failed: 1, skipped: 0, edited: 0 },
      results: [
        { fieldId: "af-1", result: "filled" },
        { fieldId: "af-3", result: "failed", error: "Forbidden file" },
      ],
    });
  });

  it("aborts FILL_FIELDS when tabId or origin changed since scanning", async () => {
    const { deps, tabBridge } = makeDeps(config);
    const wrongTab = await handleMessage(
      {
        type: "FILL_FIELDS",
        mappingId: "m1",
        source: { type: "profile", id: "p1", name: "Rahul" },
        expectedTabId: 99,
        expectedUrl: scannedUrl,
        targets: [{ fieldId: "af-1", type: "text", value: "Rahul Shah", originalValue: "Rahul Shah" }],
        fieldsMeta: [FIELDS[0]!],
      },
      deps,
    );
    expect(wrongTab).toMatchObject({ type: "FILL_ERROR", kind: "fill_failed" });

    const wrongOrigin = await handleMessage(
      {
        type: "FILL_FIELDS",
        mappingId: "m1",
        source: { type: "profile", id: "p1", name: "Rahul" },
        expectedTabId: 42,
        expectedUrl: "https://evil.example.com/form",
        targets: [{ fieldId: "af-1", type: "text", value: "Rahul Shah", originalValue: "Rahul Shah" }],
        fieldsMeta: [FIELDS[0]!],
      },
      deps,
    );
    expect(wrongOrigin).toMatchObject({ type: "FILL_ERROR", kind: "fill_failed" });
    expect(tabBridge.sendToTab).not.toHaveBeenCalled();
  });

  it("preserves prior filled/skipped results in log and overlays during retry", async () => {
    const { deps, api, tabBridge } = makeDeps(config);
    const res = (await handleMessage(
      {
        type: "FILL_FIELDS",
        mappingId: "m1",
        source: { type: "profile", id: "p1", name: "Rahul" },
        expectedTabId: 42,
        expectedUrl: scannedUrl,
        targets: [{ fieldId: "af-2", type: "text", value: "Fixed", originalValue: "Orig" }],
        fieldsMeta: [FIELDS[0]!, { ...FIELDS[1]!, type: "text" }, FIELDS[2]!],
        priorResults: [
          { fieldId: "af-1", finalValue: "Rahul Shah", edited: false, result: "filled", error: null },
          { fieldId: "af-2", finalValue: "Orig", edited: false, result: "failed", error: "Missing" },
          { fieldId: "af-3", finalValue: null, edited: false, result: "skipped", error: null },
        ],
      },
      deps,
    )) as FillResponse;
    expect(tabBridge.sendToTab).toHaveBeenCalledWith(42, {
      type: "CONTENT_FILL",
      targets: [{ fieldId: "af-2", type: "text", value: "Fixed", dateFormatHint: null, file: null }],
    });
    expect(tabBridge.sendToTab).toHaveBeenCalledWith(42, {
      type: "CONTENT_SHOW_RESULT_OVERLAYS",
      items: [
        { fieldId: "af-1", result: "filled", error: null },
        { fieldId: "af-2", result: "filled", error: null },
        { fieldId: "af-3", result: "skipped", error: null },
      ],
    });
    expect(api.saveMappings).toHaveBeenCalledWith("http://localhost:8080", SECRET, "m1", [
      { fieldId: "af-1", finalValue: "Rahul Shah", edited: false, result: "filled", error: null },
      { fieldId: "af-2", finalValue: "Fixed", edited: true, result: "filled", error: null },
      { fieldId: "af-3", finalValue: null, edited: false, result: "skipped", error: null },
    ]);
    expect(res).toMatchObject({
      type: "FILL_RESULT",
      summary: { filled: 2, failed: 0, skipped: 1, edited: 1 },
    });
  });

  it("returns savedToLog false when saveMappings fails without aborting fill results", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { deps } = makeDeps(config, {
      api: {
        saveMappings: vi.fn(async () => {
          throw new ApiError("http", "log down", 500);
        }),
      },
    });
    const res = (await handleMessage(
      {
        type: "FILL_FIELDS",
        mappingId: "m1",
        source: { type: "profile", id: "p1", name: "Rahul" },
        expectedTabId: 42,
        expectedUrl: scannedUrl,
        targets: [{ fieldId: "af-1", type: "text", value: "Rahul Shah", originalValue: "Rahul Shah" }],
        fieldsMeta: [FIELDS[0]!],
      },
      deps,
    )) as FillResponse;
    expect(res).toMatchObject({ type: "FILL_RESULT", savedToLog: false, summary: { filled: 1 } });
  });

  it("forwards HOVER_FIELD and CLEAR_OVERLAYS only when tabId and origin match", async () => {
    const { deps, tabBridge } = makeDeps(config);
    await handleMessage(
      {
        type: "HOVER_FIELD",
        expectedTabId: 42,
        expectedUrl: scannedUrl,
        items: [{ fieldId: "af-1", index: 1, included: true }],
        hoveredFieldId: "af-1",
      },
      deps,
    );
    expect(tabBridge.sendToTab).toHaveBeenCalledWith(42, {
      type: "CONTENT_SHOW_REVIEW_OVERLAYS",
      items: [{ fieldId: "af-1", index: 1, included: true }],
      hoveredFieldId: "af-1",
    });

    await handleMessage(
      { type: "CLEAR_OVERLAYS", expectedTabId: 42, expectedUrl: scannedUrl },
      deps,
    );
    expect(tabBridge.sendToTab).toHaveBeenCalledWith(42, { type: "CONTENT_CLEAR_OVERLAYS" });

    vi.mocked(tabBridge.sendToTab).mockClear();
    await handleMessage(
      {
        type: "HOVER_FIELD",
        expectedTabId: 99,
        expectedUrl: scannedUrl,
        items: [],
        hoveredFieldId: null,
      },
      deps,
    );
    await handleMessage(
      { type: "CLEAR_OVERLAYS", expectedTabId: 42, expectedUrl: "https://other.example.com" },
      deps,
    );
    expect(tabBridge.sendToTab).not.toHaveBeenCalled();
  });
});

describe("isMessage", () => {
  it.each([
    { type: "CONNECT", backendUrl: "u", token: "t" },
    { type: "SAVE_BACKEND_URL", backendUrl: "u" },
    { type: "DISCONNECT" },
    { type: "GET_STATUS" },
    { type: "OPEN_PANEL", windowId: 1 },
    { type: "GET_ACTIVE_TAB" },
    { type: "GET_SOURCES" },
    { type: "SCAN_AND_MAP", sourceType: "profile", sourceId: "p1" },
    {
      type: "FILL_FIELDS",
      mappingId: "m1",
      source: { type: "profile", id: "p1", name: "Rahul" },
      expectedTabId: 1,
      expectedUrl: "https://example.com",
      targets: [],
      fieldsMeta: [],
    },
    {
      type: "HOVER_FIELD",
      expectedTabId: 1,
      expectedUrl: "https://example.com",
      items: [],
      hoveredFieldId: null,
    },
    { type: "CLEAR_OVERLAYS", expectedTabId: 1, expectedUrl: "https://example.com" },
  ])("accepts %j", (value) => expect(isMessage(value)).toBe(true));

  it.each([
    null,
    undefined,
    "GET_STATUS",
    42,
    {},
    { type: "UNKNOWN" },
    { type: "CONNECT" },
    { type: "SAVE_BACKEND_URL" },
    { type: "OPEN_PANEL" },
    { type: "SCAN_AND_MAP", sourceType: "bad", sourceId: "1" },
    { type: "FILL_FIELDS", mappingId: "m1" },
    { type: "HOVER_FIELD", expectedTabId: 1, expectedUrl: "https://e", items: "nope", hoveredFieldId: null },
    { type: "CLEAR_OVERLAYS" },
  ])("rejects %j", (value) => expect(isMessage(value)).toBe(false));
});

describe("CONNECT_VIA_DASHBOARD", () => {
  const message = { type: "CONNECT_VIA_DASHBOARD" } as const;

  it("opens the dashboard connect page with the device name and stores the pending tab", async () => {
    const { deps, connect, pending } = makeDeps({ backendUrl: "https://dash.example.com" });
    const response = await handleMessage(message, deps);
    expect(response).toEqual({ type: "CONNECT_STARTED" });
    expect(connect.openTab).toHaveBeenCalledWith(
      "https://dash.example.com/connect-extension?device=Chrome+on+Win32",
    );
    expect(await pending.get()).toEqual({
      tabId: 77,
      origin: "https://dash.example.com",
      startedAt: 1_000,
      deviceName: "Chrome on Win32",
    });
  });

  it("rejects without a saved backend URL", async () => {
    const { deps, connect } = makeDeps();
    expect(await handleMessage(message, deps)).toMatchObject({ type: "CONNECT_FAILED", kind: "no_url" });
    expect(connect.openTab).not.toHaveBeenCalled();
  });

  it("rejects an insecure saved URL", async () => {
    const { deps } = makeDeps({ backendUrl: "http://dash.example.com" });
    expect(await handleMessage(message, deps)).toMatchObject({ kind: "invalid_url" });
  });

  it("rejects without the host permission", async () => {
    const { deps, connect } = makeDeps(
      { backendUrl: "https://dash.example.com" },
      { hasHostPermission: async () => false },
    );
    expect(await handleMessage(message, deps)).toMatchObject({ kind: "permission" });
    expect(connect.openTab).not.toHaveBeenCalled();
  });

  it("fails cleanly when Chrome returns no tab id", async () => {
    const { deps, connect, pending } = makeDeps({ backendUrl: "https://dash.example.com" });
    vi.mocked(connect.openTab).mockResolvedValueOnce(undefined);
    expect(await handleMessage(message, deps)).toMatchObject({ kind: "open_failed" });
    expect(await pending.get()).toBeNull();
  });

  it("is a valid message", () => {
    expect(isMessage(message)).toBe(true);
  });
});
