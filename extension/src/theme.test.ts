// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

import { applyTheme, DARK_THEME_CLASS } from "./theme";

function fakeWindow(matches: boolean) {
  let listener: ((event: { matches: boolean }) => void) | null = null;
  const media = {
    matches,
    addEventListener: (_type: string, fn: (event: { matches: boolean }) => void) => {
      listener = fn;
    },
  };
  const win = { matchMedia: vi.fn(() => media), document } as unknown as Window;
  return { win, change: (value: boolean) => listener?.({ matches: value }) };
}

describe("applyTheme", () => {
  it("swaps to the dark tokens when the system is dark and follows later changes", () => {
    document.documentElement.className = "";
    const { win, change } = fakeWindow(true);

    applyTheme(win);
    expect(document.documentElement.classList.contains(DARK_THEME_CLASS)).toBe(true);

    change(false);
    expect(document.documentElement.classList.contains(DARK_THEME_CLASS)).toBe(false);
  });

  it("stays light when the system is light", () => {
    document.documentElement.className = "";
    applyTheme(fakeWindow(false).win);
    expect(document.documentElement.classList.contains(DARK_THEME_CLASS)).toBe(false);
  });
});
