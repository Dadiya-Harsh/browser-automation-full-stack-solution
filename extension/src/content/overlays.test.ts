// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  OVERLAY_ROOT_ID,
  RESULT_AUTO_CLEAR_MS,
  REVIEW_AUTO_CLEAR_MS,
  clearOverlays,
  showResultOverlays,
  showReviewOverlays,
} from "./overlays";

function mockRect(el: HTMLElement, rect: Partial<DOMRect>): void {
  const full = {
    width: 180,
    height: 32,
    top: 40,
    left: 20,
    right: 200,
    bottom: 72,
    x: 20,
    y: 40,
    toJSON: () => ({}),
    ...rect,
  };
  vi.spyOn(el, "getBoundingClientRect").mockReturnValue(full as DOMRect);
}

describe("in-page overlays", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = `
      <form>
        <input data-af-id="af-1" type="text" />
        <input data-af-id="af-2" type="text" />
        <input data-af-id="af-3" type="text" />
      </form>
    `;
    mockRect(document.querySelector('[data-af-id="af-1"]') as HTMLElement, { top: 40, bottom: 72 });
    mockRect(document.querySelector('[data-af-id="af-2"]') as HTMLElement, { top: 90, bottom: 122 });
    mockRect(document.querySelector('[data-af-id="af-3"]') as HTMLElement, { top: 140, bottom: 172 });
  });

  afterEach(() => {
    clearOverlays(document);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("applies outline styles without border and renders numbered badges in review mode", () => {
    showReviewOverlays(
      [
        { fieldId: "af-1", index: 1, included: true },
        { fieldId: "af-2", index: 2, included: true },
        { fieldId: "af-3", index: 3, included: false },
      ],
      "af-2",
      document,
    );

    const f1 = document.querySelector('[data-af-id="af-1"]') as HTMLElement;
    const f2 = document.querySelector('[data-af-id="af-2"]') as HTMLElement;
    const f3 = document.querySelector('[data-af-id="af-3"]') as HTMLElement;

    expect(f1.style.outline).toContain("1.5px");
    expect(f1.style.outline.toLowerCase()).toMatch(/#5b5bd6|rgb\(91,\s*91,\s*214\)/);
    expect(f1.style.border).toBe("");

    expect(f2.style.outline).toContain("2px");
    expect(f2.style.boxShadow).toContain("rgba(91, 91, 214, 0.2)");
    expect(f2.style.border).toBe("");

    expect(f3.style.outline).toBe("");

    const root = document.getElementById(OVERLAY_ROOT_ID);
    expect(root).not.toBeNull();
    const badge1 = root?.querySelector('[data-af-badge="af-1"]') as HTMLElement;
    const badge2 = root?.querySelector('[data-af-badge="af-2"]') as HTMLElement;
    expect(badge1.textContent).toBe("1");
    expect(badge1.style.display).toBe("flex");
    expect(badge2.textContent).toBe("2");
    expect(root?.querySelector('[data-af-badge="af-3"]')).toBeNull();
  });

  it("renders result outlines, badges, error pills, and auto-clears after 4000ms", () => {
    showResultOverlays(
      [
        { fieldId: "af-1", result: "filled", error: null },
        { fieldId: "af-2", result: "failed", error: "Option not found" },
        { fieldId: "af-3", result: "skipped", error: null },
      ],
      document,
    );

    const f1 = document.querySelector('[data-af-id="af-1"]') as HTMLElement;
    const f2 = document.querySelector('[data-af-id="af-2"]') as HTMLElement;
    const f3 = document.querySelector('[data-af-id="af-3"]') as HTMLElement;

    expect(f1.style.outline.toLowerCase()).toMatch(/#15803d|rgb\(21,\s*128,\s*61\)/);
    expect(f2.style.outline.toLowerCase()).toMatch(/#c0262d|rgb\(192,\s*38,\s*45\)/);
    expect(f3.style.outline).toBe("");

    const root = document.getElementById(OVERLAY_ROOT_ID);
    expect(root?.querySelector('[data-af-badge="af-1"]')?.textContent).toBe("✓");
    expect(root?.querySelector('[data-af-badge="af-2"]')?.textContent).toBe("!");
    expect(root?.querySelector('[data-af-error="af-2"]')?.textContent).toBe("Option not found");

    vi.advanceTimersByTime(RESULT_AUTO_CLEAR_MS - 1);
    expect(document.getElementById(OVERLAY_ROOT_ID)).not.toBeNull();

    vi.advanceTimersByTime(1);
    expect(document.getElementById(OVERLAY_ROOT_ID)).toBeNull();
    expect(f1.style.outline).toBe("");
    expect(f2.style.outline).toBe("");
  });

  it("removes review outlines on its own if nothing clears them", () => {
    const f1 = document.querySelector('[data-af-id="af-1"]') as HTMLElement;
    showReviewOverlays([{ fieldId: "af-1", index: 1, included: true }], null, document);
    expect(f1.style.outline).not.toBe("");

    vi.advanceTimersByTime(REVIEW_AUTO_CLEAR_MS);

    expect(f1.style.outline).toBe("");
    expect(document.getElementById(OVERLAY_ROOT_ID)).toBeNull();
  });

  it("hides badges and error pills when anchor is zero-size, off-screen, or disconnected", () => {
    const f1 = document.querySelector('[data-af-id="af-1"]') as HTMLElement;
    const f2 = document.querySelector('[data-af-id="af-2"]') as HTMLElement;
    const f3 = document.querySelector('[data-af-id="af-3"]') as HTMLElement;

    mockRect(f1, { width: 0, height: 0, top: 0, bottom: 0, left: 0, right: 0 });
    mockRect(f2, { top: -200, bottom: -168 });

    showResultOverlays(
      [
        { fieldId: "af-1", result: "filled", error: null },
        { fieldId: "af-2", result: "failed", error: "Offscreen" },
        { fieldId: "af-3", result: "filled", error: null },
      ],
      document,
    );

    expect(
      (document.querySelector('[data-af-badge="af-1"]') as HTMLElement).style.display,
    ).toBe("none");
    expect(
      (document.querySelector('[data-af-badge="af-2"]') as HTMLElement).style.display,
    ).toBe("none");
    expect(
      (document.querySelector('[data-af-error="af-2"]') as HTMLElement).style.display,
    ).toBe("none");
    expect(
      (document.querySelector('[data-af-badge="af-3"]') as HTMLElement).style.display,
    ).toBe("flex");

    f3.remove();
    window.dispatchEvent(new Event("scroll"));
    expect(
      (document.querySelector('[data-af-badge="af-3"]') as HTMLElement).style.display,
    ).toBe("none");
  });

  it("stores overlay state on the document symbol so clearOverlays works across re-evaluations", () => {
    showReviewOverlays([{ fieldId: "af-1", index: 1, included: true }], null, document);
    const stateSymbol = Symbol.for("autofill-agent.overlay-state");
    expect((document as unknown as Record<symbol, unknown>)[stateSymbol]).toBeDefined();

    clearOverlays(document);
    const f1 = document.querySelector('[data-af-id="af-1"]') as HTMLElement;
    expect(f1.style.outline).toBe("");
    expect(document.getElementById(OVERLAY_ROOT_ID)).toBeNull();
  });
});
