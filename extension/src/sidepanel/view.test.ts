import { describe, expect, it } from "vitest";

import type { ConnectionState } from "../messages";
import type { MapResponse, ScanResult, ScannedField } from "../types/forms";
import {
  buildFillTargets,
  buildRetryPayload,
  createResultRows,
  createReviewRows,
  filterDocuments,
  filterProfiles,
  mergeRetryResults,
  resolveSelectedSource,
  summarizeReviewRows,
  toggleReviewRowIncluded,
  updateResultRetryValue,
  updateReviewRowValue,
} from "./reviewState";
import {
  confidenceBadge,
  dotClass,
  fieldDisplayLabel,
  formatResultValue,
  formatTabLocation,
  getEdgeView,
  getPanelView,
  hostOf,
  typeChipLabel,
} from "./view";

const labels = (state: ConnectionState, host: string | null = "dash.example.com") =>
  getPanelView(state, host).actions.map((a) => a.label);

const makeField = (overrides: Partial<ScannedField> = {}): ScannedField => ({
  fieldId: "af-1",
  tag: "input",
  type: "text",
  name: "fullName",
  id: "full-name",
  label: "Full name",
  placeholder: null,
  ariaLabel: null,
  required: true,
  section: null,
  options: null,
  currentValue: "",
  ...overrides,
});

const SAMPLE_SCAN: ScanResult = {
  page: { url: "https://hire.acme-example.com/candidates/new", title: "Add", formHeading: null },
  fields: [
    makeField({ fieldId: "af-1", label: "Full name", type: "text" }),
    makeField({ fieldId: "af-2", label: "Notice period", type: "text" }),
    makeField({ fieldId: "af-3", label: "Cover note", type: "textarea" }),
  ],
};

const SAMPLE_MAP: MapResponse = {
  mappingId: "m1",
  source: { type: "profile", id: "p1", name: "Rahul Shah" },
  summary: { total: 3, matched: 1, lowConfidence: 1, noMatch: 1 },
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
      value: "30 days",
      displayValue: "30 days",
      sourceKey: "notice_period",
      confidence: "low",
      method: "ai",
      note: "Check unit",
    },
    {
      fieldId: "af-3",
      value: null,
      displayValue: null,
      sourceKey: null,
      confidence: "none",
      method: "rule",
      note: null,
    },
  ],
  ai: { used: true, provider: "groq", model: "llama", cached: false },
};

describe("getPanelView", () => {
  it("disconnected offers settings", () => {
    const view = getPanelView({ status: "disconnected" }, null);
    expect(view.title).toBe("AutoFill Agent");
    expect(view.layout).toBe("welcome");
    expect(view.steps).toEqual(["Pick a profile", "Scan the form on the page", "Review the values, then Fill"]);
    expect(labels({ status: "disconnected" })).toEqual(["Connect to your AutoFill Agent"]);
    expect(view.actions[0]?.id).toBe("open-settings");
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

describe("getEdgeView", () => {
  it("builds no_form with Scan again", () => {
    const view = getEdgeView("no_form", "dash.example.com", "");
    expect(view.title).toBe("No form on this page");
    expect(view.actions.map((a) => a.label)).toEqual(["Scan again"]);
  });

  it("builds restricted page view", () => {
    const view = getEdgeView("restricted", "dash.example.com", "");
    expect(view.title).toBe("Chrome doesn't allow this page");
    expect(view.actions).toEqual([]);
  });

  it("builds the unreachable view with the design copy", () => {
    const view = getEdgeView("unreachable", "dash.example.com", "");
    expect(view.title).toBe("Can't reach dash.example.com");
    expect(view.body).toBe("Check your internet connection and that your AutoFill Agent backend is running.");
    expect(view.actions.map((a) => a.label)).toEqual(["Retry", "Open settings"]);
  });

  it("builds the session expired view with Reconnect", () => {
    const view = getEdgeView("reconnect", null, "");
    expect(view.title).toBe("Session expired");
    expect(view.body).toBe("Your access token was revoked or timed out. Reconnect to keep filling forms.");
    expect(view.actions.map((a) => a.label)).toEqual(["Reconnect"]);
  });

  it("builds no_profiles view with Open dashboard only", () => {
    const view = getEdgeView("no_profiles", "dash.example.com", "");
    expect(view.title).toBe("No profiles yet");
    expect(view.actions.map((a) => a.label)).toEqual(["Open dashboard"]);
  });
});

describe("reviewState", () => {
  it("builds review rows, excludes no-match by default, and summarizes counts", () => {
    const rows = createReviewRows(SAMPLE_SCAN, SAMPLE_MAP);
    expect(summarizeReviewRows(rows)).toEqual({
      total: 3,
      matched: 1,
      lowConfidence: 1,
      noMatch: 1,
      includedCount: 2,
    });
  });

  it("auto-includes a no-match row when user types a value and excludes when cleared", () => {
    let rows = createReviewRows(SAMPLE_SCAN, SAMPLE_MAP);
    rows = updateReviewRowValue(rows, "af-3", "Hello world");
    expect(rows[2]?.included).toBe(true);
    expect(summarizeReviewRows(rows).includedCount).toBe(3);

    rows = updateReviewRowValue(rows, "af-3", "");
    expect(rows[2]?.included).toBe(false);
    expect(rows[2]?.value).toBeNull();
    expect(summarizeReviewRows(rows).includedCount).toBe(2);
  });

  it("toggles rows and builds fill targets preserving originalValue for skipped fields", () => {
    let rows = createReviewRows(SAMPLE_SCAN, SAMPLE_MAP);
    rows = toggleReviewRowIncluded(rows, "af-2", false);
    const targets = buildFillTargets(rows);
    expect(targets).toEqual([
      {
        fieldId: "af-1",
        type: "text",
        value: "Rahul Shah",
        originalValue: "Rahul Shah",
        dateFormatHint: null,
      },
      {
        fieldId: "af-2",
        type: "text",
        value: null,
        originalValue: "30 days",
        dateFormatHint: null,
      },
      {
        fieldId: "af-3",
        type: "textarea",
        value: null,
        originalValue: null,
        dateFormatHint: null,
      },
    ]);
  });

  it("blocks toggling on a non-checkbox row with null value, and initializes true for a no-match checkbox", () => {
    const scan: ScanResult = {
      page: SAMPLE_SCAN.page,
      fields: [
        makeField({ fieldId: "af-1", label: "Cover", type: "textarea" }),
        makeField({ fieldId: "af-2", label: "Relocate", type: "checkbox" }),
      ],
    };
    const map: MapResponse = {
      ...SAMPLE_MAP,
      fields: [
        { fieldId: "af-1", value: null, displayValue: null, sourceKey: null, confidence: "none", method: "rule", note: null },
        { fieldId: "af-2", value: null, displayValue: null, sourceKey: null, confidence: "none", method: "rule", note: null },
      ],
    };
    let rows = createReviewRows(scan, map);
    rows = toggleReviewRowIncluded(rows, "af-1", true);
    expect(rows[0]?.included).toBe(false);

    rows = toggleReviewRowIncluded(rows, "af-2", true);
    expect(rows[1]?.included).toBe(true);
    expect(rows[1]?.value).toBe(true);
  });

  it("builds retry payload preserving originalValue and priorResults and merges retried results", () => {
    let resultRows = createResultRows(
      SAMPLE_SCAN,
      [
        { fieldId: "af-1", finalValue: "Rahul Shah", edited: false, result: "filled", error: null },
        { fieldId: "af-2", finalValue: "30 days", edited: false, result: "failed", error: "Option missing" },
        { fieldId: "af-3", finalValue: null, edited: false, result: "skipped", error: null },
      ],
      SAMPLE_MAP,
    );
    resultRows = updateResultRetryValue(resultRows, "af-2", "1 month");
    const retry = buildRetryPayload(resultRows);
    expect(retry.targets).toEqual([
      { fieldId: "af-2", type: "text", value: "1 month", originalValue: "30 days", dateFormatHint: null },
    ]);
    expect(retry.fieldsMeta).toHaveLength(3);
    expect(retry.priorResults).toHaveLength(3);
    const merged = mergeRetryResults(resultRows, [
      { fieldId: "af-2", finalValue: "1 month", edited: true, result: "filled", error: null },
    ]);
    expect(merged.summary).toEqual({ filled: 2, failed: 0, skipped: 1, edited: 1 });
  });

  it("filters profiles and documents and resolves selection strictly within preferredTab", () => {
    const profiles = [
      { id: "p1", name: "Rahul Shah - candidate", type: "candidate", fieldCount: 10, lastUsedAt: null },
      { id: "p2", name: "Acme Vendor", type: "vendor", fieldCount: 6, lastUsedAt: null },
    ];
    const docs = [
      {
        id: "d1",
        filename: "rahul_resume.pdf",
        mimeType: "application/pdf",
        profileTypeHint: "candidate",
        fieldCount: 12,
        createdAt: "2026-12-10T00:00:00Z",
      },
    ];
    expect(filterProfiles(profiles, "vendor")).toHaveLength(1);
    expect(filterDocuments(docs, "resume")).toHaveLength(1);
    const resolved = resolveSelectedSource(profiles, docs, "document", { type: "profile", id: "p1" });
    expect(resolved.selected?.id).toBe("d1");
    expect(resolved.selected?.type).toBe("document");

    const emptyDocTab = resolveSelectedSource(profiles, [], "document", { type: "profile", id: "p1" });
    expect(emptyDocTab).toEqual({ activeTab: "document", selected: null });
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

  it("formats tab location, field labels, confidence badges, and masked passwords", () => {
    expect(
      formatTabLocation({ url: "https://hire.acme-example.com/candidates/new", title: "", allowed: true }),
    ).toEqual({
      host: "hire.acme-example.com",
      path: "/candidates/new",
      badge: "H",
      fullText: "hire.acme-example.com/candidates/new",
    });
    expect(fieldDisplayLabel(makeField({ label: null, ariaLabel: "Work email" }))).toBe("Work email");
    expect(typeChipLabel("select-one")).toBe("dropdown");
    expect(confidenceBadge("low").label).toBe("Low");
    expect(
      formatResultValue(makeField({ type: "password" }), {
        fieldId: "af-1",
        finalValue: null,
        edited: false,
        result: "filled",
        error: null,
      }),
    ).toEqual({ text: "••••••", muted: false });
  });
});
