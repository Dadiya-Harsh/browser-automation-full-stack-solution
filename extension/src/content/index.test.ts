// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ContentResponse } from "../types/forms";
import { handleContentMessage, isContentMessage, registerContentListener } from "./index";

describe("content index", () => {
  const listSymbol = Symbol.for("autofill-agent.content-script-registered");
  const originalChrome = (globalThis as { chrome?: unknown }).chrome;

  beforeEach(() => {
    document.body.innerHTML = `
      <form>
        <label for="email">Email</label>
        <input id="email" type="email" />
      </form>
    `;
    delete (window as unknown as Record<symbol, unknown>)[listSymbol];
  });

  afterEach(() => {
    delete (window as unknown as Record<symbol, unknown>)[listSymbol];
    if (originalChrome === undefined) {
      delete (globalThis as { chrome?: unknown }).chrome;
    } else {
      (globalThis as { chrome?: unknown }).chrome = originalChrome;
    }
    vi.restoreAllMocks();
  });

  it("validates ContentMessage payloads strictly", () => {
    expect(isContentMessage({ type: "CONTENT_SCAN" })).toBe(true);
    expect(isContentMessage({ type: "CONTENT_CLEAR_OVERLAYS" })).toBe(true);
    expect(
      isContentMessage({
        type: "CONTENT_FILL",
        targets: [{ fieldId: "af-1", type: "text", value: "abc" }],
      }),
    ).toBe(true);
    expect(
      isContentMessage({
        type: "CONTENT_SHOW_REVIEW_OVERLAYS",
        items: [{ fieldId: "af-1", index: 1, included: true }],
        hoveredFieldId: null,
      }),
    ).toBe(true);
    expect(
      isContentMessage({
        type: "CONTENT_SHOW_RESULT_OVERLAYS",
        items: [{ fieldId: "af-1", result: "filled", error: null }],
      }),
    ).toBe(true);

    expect(isContentMessage(null)).toBe(false);
    expect(isContentMessage({ type: "UNKNOWN" })).toBe(false);
    expect(isContentMessage({ type: "CONTENT_FILL", targets: [{ bad: true }] })).toBe(false);
    expect(
      isContentMessage({
        type: "CONTENT_SHOW_REVIEW_OVERLAYS",
        items: [{ fieldId: "af-1", index: "1", included: true }],
      }),
    ).toBe(false);
    expect(
      isContentMessage({
        type: "CONTENT_SHOW_RESULT_OVERLAYS",
        items: [{ fieldId: "af-1", result: "invalid", error: null }],
      }),
    ).toBe(false);
  });

  it("handles sync messages immediately and returns true for async CONTENT_FILL", async () => {
    const responses: ContentResponse[] = [];
    const syncReturn = handleContentMessage({ type: "CONTENT_SCAN" }, (res) => responses.push(res));
    expect(syncReturn).toBe(false);
    expect(responses[0]).toMatchObject({ ok: true });

    const asyncResponses: ContentResponse[] = [];
    const asyncReturn = await new Promise<boolean>((resolve) => {
      const keepOpen = handleContentMessage(
        {
          type: "CONTENT_FILL",
          targets: [{ fieldId: "af-1", type: "email", value: "a@b.com" }],
        },
        (res) => {
          asyncResponses.push(res);
          resolve(keepOpen);
        },
      );
      expect(keepOpen).toBe(true);
    });

    expect(asyncReturn).toBe(true);
    expect(asyncResponses[0]).toMatchObject({
      ok: true,
      results: [{ fieldId: "af-1", result: "filled", finalValue: "a@b.com" }],
    });
  });

  it("registers the chrome.runtime.onMessage listener only once per window", () => {
    const addListener = vi.fn();
    (globalThis as { chrome?: unknown }).chrome = {
      runtime: {
        onMessage: { addListener },
      },
    };

    registerContentListener(window);
    registerContentListener(window);

    expect(addListener).toHaveBeenCalledTimes(1);
  });

  it("ignores messages that do not come from this extension", () => {
    const addListener = vi.fn();
    (globalThis as { chrome?: unknown }).chrome = {
      runtime: { id: "own-id", onMessage: { addListener } },
    };
    registerContentListener(window);
    const listener = addListener.mock.calls[0]?.[0] as (
      message: unknown,
      sender: { id?: string },
      sendResponse: (response: ContentResponse) => void,
    ) => boolean;
    const sendResponse = vi.fn();

    const foreign = listener({ type: "CONTENT_SCAN" }, { id: "other-extension" }, sendResponse);
    const own = listener({ type: "CONTENT_SCAN" }, { id: "own-id" }, sendResponse);

    expect(foreign).toBe(false);
    expect(own).toBe(false);
    expect(sendResponse).toHaveBeenCalledTimes(1);
  });
});
