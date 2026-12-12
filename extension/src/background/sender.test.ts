import { describe, expect, it } from "vitest";

import { isTrustedExtensionSender } from "./sender";

const RUNTIME_ID = "abcdefghijklmnop";

describe("isTrustedExtensionSender", () => {
  it("allows options page opened in a browser tab", () => {
    expect(
      isTrustedExtensionSender(
        {
          id: RUNTIME_ID,
          url: `chrome-extension://${RUNTIME_ID}/src/options/options.html`,
          tab: { id: 12 },
        },
        RUNTIME_ID,
      ),
    ).toBe(true);
  });

  it("allows side panel with no tab", () => {
    expect(
      isTrustedExtensionSender(
        {
          id: RUNTIME_ID,
          url: `chrome-extension://${RUNTIME_ID}/src/sidepanel/sidepanel.html`,
        },
        RUNTIME_ID,
      ),
    ).toBe(true);
  });

  it("blocks content scripts on web pages", () => {
    expect(
      isTrustedExtensionSender(
        {
          id: RUNTIME_ID,
          url: "http://localhost:8090/candidates/new",
          tab: { id: 5 },
        },
        RUNTIME_ID,
      ),
    ).toBe(false);
  });

  it("blocks other extensions", () => {
    expect(
      isTrustedExtensionSender(
        {
          id: "other-extension-id",
          url: "chrome-extension://other-extension-id/options.html",
        },
        RUNTIME_ID,
      ),
    ).toBe(false);
  });
});
