import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { EMBEDDED_FORM_URL, ROUTES } from "../config";
import { renderApp } from "./renderApp";

describe("referrals page", () => {
  it("embeds the same-origin referral form in an iframe", () => {
    renderApp({ path: `${ROUTES.embedded}?modal=0` });

    expect(screen.getByTitle("Referral form")).toHaveAttribute("src", EMBEDDED_FORM_URL);
  });
});
