import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { ROUTES } from "../config";
import { shouldShowConsentModal } from "../lib/modal";
import { renderApp } from "./renderApp";

describe("cookie consent modal", () => {
  it("appears when forced with ?modal=1 and closes on Accept", async () => {
    renderApp({ path: `${ROUTES.candidates}?modal=1` });

    expect(screen.getByRole("dialog", { name: "We use cookies" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Accept" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("closes with the Close button", async () => {
    renderApp({ path: `${ROUTES.candidates}?modal=1` });

    await userEvent.click(screen.getByRole("button", { name: "Close" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("stays hidden with ?modal=0 even when the random roll would show it", () => {
    expect(shouldShowConsentModal("?modal=0", () => 0)).toBe(false);
  });

  it("falls back to the random roll when no flag is given", () => {
    expect(shouldShowConsentModal("", () => 0)).toBe(true);
    expect(shouldShowConsentModal("", () => 0.99)).toBe(false);
  });
});
