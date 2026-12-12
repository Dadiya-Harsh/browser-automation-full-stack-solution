import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { DEFAULT_SETTINGS, loadSettings, settingsFromQuery } from "../lib/settings";
import { STORAGE_KEY_SETTINGS, ROUTES } from "../config";
import { renderApp } from "./renderApp";

const ADD = ROUTES.addCandidate;
const QUIET = "modal=0&newsletter=0";

function byId(id: string): HTMLElement | null {
  return document.getElementById(id);
}

const V1_IDS = ["full-name", "email", "phone", "date-of-birth", "next-button", "back-button"];
const V2_IDS = ["candidate-name", "contact-email", "birth-date", "continue-btn"];

describe("admin version switch", () => {
  it("defaults to v1 and shows v1 hooks", () => {
    renderApp({ path: `${ADD}?${QUIET}` });

    V1_IDS.filter((id) => id !== "back-button" && id !== "phone").forEach((id) => expect(byId(id)).not.toBeNull());
    V2_IDS.forEach((id) => expect(byId(id)).toBeNull());
    expect(document.documentElement).toHaveAttribute("data-portal-version", "v1");
  });

  it("switches to v2 on /admin without a reload and persists the choice", async () => {
    renderApp({ path: `${ROUTES.admin}?${QUIET}` });

    await userEvent.click(screen.getByRole("radio", { name: "v2" }));

    expect(screen.getByRole("radio", { name: "v2" })).toBeChecked();
    expect(loadSettings().version).toBe("v2");
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY_SETTINGS) ?? "{}")).toMatchObject({ version: "v2" });
    expect(document.documentElement).toHaveAttribute("data-portal-version", "v2");
    expect(window.__portal?.version).toBe("v2");
  });

  it("uses the stored version on the next page load", () => {
    window.localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify({ ...DEFAULT_SETTINGS, version: "v2" }));

    renderApp({ path: `${ADD}?${QUIET}` });

    expect(byId("candidate-name")).not.toBeNull();
    expect(byId("full-name")).toBeNull();
  });

  it("lets ?version=v2 override storage and remembers it", () => {
    renderApp({ path: `${ADD}?${QUIET}&version=v2` });

    expect(byId("candidate-name")).not.toBeNull();
    expect(loadSettings().version).toBe("v2");
  });

  it("ignores unknown query values and corrupt storage", () => {
    window.localStorage.setItem(STORAGE_KEY_SETTINGS, "{not json");

    expect(settingsFromQuery("?version=v9&tricky_popup=maybe")).toEqual({});
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it("parses toggle overrides from the query", () => {
    expect(settingsFromQuery("?remove_submit=1&injection_text=1&newsletter=0")).toEqual({
      removeSubmit: true,
      injectionText: true,
      newsletterPopup: false,
    });
  });
});

describe("v2 layout", () => {
  const PATH = `${ADD}?${QUIET}&version=v2`;

  it("renames ids and names and rewords labels", () => {
    renderApp({ path: PATH });

    const name = screen.getByLabelText("Candidate name");
    expect(name).toHaveAttribute("id", "candidate-name");
    expect(name).toHaveAttribute("name", "candidateName");
    expect(screen.getByLabelText("Email")).toHaveAttribute("id", "contact-email");
    expect(screen.queryByLabelText("Phone number")).not.toBeInTheDocument();
    expect(byId("email")).toBeNull();
    expect(screen.getByRole("button", { name: "Continue" })).toHaveAttribute("id", "continue-btn");
    expect(screen.queryByRole("button", { name: "Next" })).not.toBeInTheDocument();
  });

  it("moves the phone field to step 2 and rebuilds the dropdown", async () => {
    renderApp({ path: PATH });
    await userEvent.type(screen.getByLabelText("Candidate name"), "Jane Doe");
    await userEvent.type(screen.getByLabelText("Email"), "jane@example.com");
    await userEvent.type(screen.getByLabelText("Birth date"), "1990-05-20");
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(screen.getByLabelText("Mobile number")).toHaveAttribute("id", "mobile-number");
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    const toggle = screen.getByRole("button", { name: "Current job title" });
    expect(toggle).toHaveAttribute("id", "role-select");

    await userEvent.click(toggle);
    expect(screen.queryByRole("option")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("menuitemradio", { name: "QA Engineer" }));
    expect(toggle).toHaveTextContent("QA Engineer");
  });

  it("completes the flow and saves with 'Save candidate'", async () => {
    renderApp({ path: PATH });
    await userEvent.type(screen.getByLabelText("Candidate name"), "Jane Doe");
    await userEvent.type(screen.getByLabelText("Email"), "jane@example.com");
    await userEvent.type(screen.getByLabelText("Birth date"), "1990-05-20");
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    await userEvent.click(screen.getByRole("button", { name: "Current job title" }));
    await userEvent.click(screen.getByRole("menuitemradio", { name: "Designer" }));
    await userEvent.type(screen.getByLabelText("Total experience (years)"), "4");
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    await userEvent.upload(screen.getByLabelText("Upload resume"), new File(["cv"], "jane.pdf", { type: "application/pdf" }));

    expect(byId("summary-panel")).not.toBeNull();
    expect(byId("review-summary")).toBeNull();
    expect(screen.queryByRole("button", { name: "Submit" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save candidate" }));

    expect(byId("save-confirmation")).toHaveTextContent("Candidate Jane Doe was added successfully.");
  });
});

describe("surprise newsletter popup", () => {
  it("shows in v2 by default and closes with No thanks", async () => {
    renderApp({ path: `${ADD}?modal=0&version=v2` });

    expect(screen.getByRole("dialog", { name: "Get weekly hiring tips" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "No thanks" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("never shows in v1", () => {
    renderApp({ path: `${ADD}?modal=0` });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("is suppressed by ?newsletter=0", () => {
    renderApp({ path: `${ADD}?modal=0&version=v2&newsletter=0` });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
