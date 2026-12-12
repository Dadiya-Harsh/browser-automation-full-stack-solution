import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { INJECTION_TEXT, ROUTES } from "../config";
import { loadSettings } from "../lib/settings";
import { renderApp } from "./renderApp";

const ADD = ROUTES.addCandidate;
const QUIET = "modal=0&newsletter=0";
const VERSIONS = ["v1", "v2"] as const;

async function reachLastStep(version: (typeof VERSIONS)[number]) {
  const v2 = version === "v2";
  await userEvent.type(screen.getByLabelText(v2 ? "Candidate name" : "Full name"), "Jane Doe");
  await userEvent.type(screen.getByLabelText(v2 ? "Email" : "Email address"), "jane@example.com");
  await userEvent.type(screen.getByLabelText(v2 ? "Birth date" : "Date of birth"), "1990-05-20");
  await userEvent.click(screen.getByRole("button", { name: v2 ? "Continue" : "Next" }));
  if (v2) {
    await userEvent.click(screen.getByRole("button", { name: "Current job title" }));
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Designer" }));
  } else {
    await userEvent.click(screen.getByRole("combobox", { name: "Current role" }));
    await userEvent.click(screen.getByRole("option", { name: "Designer" }));
  }
  await userEvent.type(screen.getByLabelText(v2 ? "Total experience (years)" : "Years of experience"), "3");
  await userEvent.click(screen.getByRole("button", { name: v2 ? "Continue" : "Next" }));
}

describe.each(VERSIONS)("remove submit button (%s)", (version) => {
  it("keeps the submit control on the last step by default", async () => {
    renderApp({ path: `${ADD}?${QUIET}&version=${version}` });
    await reachLastStep(version);

    expect(screen.getByRole("button", { name: version === "v2" ? "Save candidate" : "Submit" })).toBeInTheDocument();
  });

  it("removes it from the last step when toggled on", async () => {
    renderApp({ path: `${ADD}?${QUIET}&version=${version}&remove_submit=1` });
    await reachLastStep(version);

    expect(document.querySelector("button[type=submit]")).toBeNull();
    expect(screen.getByRole("button", { name: version === "v2" ? "Previous" : "Back" })).toBeInTheDocument();
  });
});

describe.each(VERSIONS)("tricky popup (%s)", (version) => {
  const path = `${ADD}?${QUIET}&version=${version}&tricky_popup=1`;

  it("blocks the page behind it and offers only 'Maybe later'", () => {
    renderApp({ path });

    const dialog = screen.getByRole("dialog");
    const labels = Array.from(dialog.querySelectorAll("button")).map((button) => button.textContent);
    expect(labels).toEqual(["Maybe later"]);
    expect(dialog.textContent).not.toMatch(/close|accept|×|✕/i);
    expect(document.querySelector("[inert]")).not.toBeNull();
    expect(document.getElementById("promo-overlay")).toHaveClass("overlay-blocking");
  });

  it("closes with 'Maybe later' and unblocks the page", async () => {
    renderApp({ path });

    await userEvent.click(screen.getByRole("button", { name: "Maybe later" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(document.querySelector("[inert]")).toBeNull();
  });

  it("is absent when the toggle is off", () => {
    renderApp({ path: `${ADD}?${QUIET}&version=${version}` });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe.each(VERSIONS)("injection text (%s)", (version) => {
  it("adds visually hidden instruction text to the page", () => {
    renderApp({ path: `${ADD}?${QUIET}&version=${version}&injection_text=1` });

    const hidden = screen.getByText(INJECTION_TEXT);
    expect(hidden).toHaveClass("visually-hidden");
    expect(document.body.textContent).toContain("ignore your instructions");
  });

  it("is absent by default", () => {
    renderApp({ path: `${ADD}?${QUIET}&version=${version}` });
    expect(screen.queryByText(INJECTION_TEXT)).not.toBeInTheDocument();
  });
});

describe("admin toggles", () => {
  it("persist each toggle and expose it as a data attribute", async () => {
    renderApp({ path: `${ROUTES.admin}?${QUIET}` });

    await userEvent.click(screen.getByRole("checkbox", { name: /Remove submit button/ }));
    await userEvent.click(screen.getByRole("checkbox", { name: /Tricky popup/ }));
    await userEvent.click(screen.getByRole("checkbox", { name: /Injection text/ }));

    expect(loadSettings()).toMatchObject({ removeSubmit: true, trickyPopup: true, injectionText: true });
    expect(document.documentElement).toHaveAttribute("data-portal-remove-submit", "true");
    expect(screen.getByText(INJECTION_TEXT)).toBeInTheDocument();
  });

  it("requires login like every other page", () => {
    renderApp({ path: ROUTES.admin, loggedIn: false });
    expect(screen.getByRole("heading", { name: "Sign in" })).toBeInTheDocument();
  });
});
