import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { ROUTES } from "../config";
import { loadCandidates } from "../lib/candidates";
import { renderApp } from "./renderApp";

const PATH = `${ROUTES.addCandidate}?modal=0`;

async function fillPersonal() {
  await userEvent.type(screen.getByLabelText("Full name"), "Jane Doe");
  await userEvent.type(screen.getByLabelText("Email address"), "jane@example.com");
  await userEvent.type(screen.getByLabelText("Date of birth"), "1990-05-20");
}

async function fillProfessional() {
  await userEvent.click(screen.getByRole("combobox", { name: "Current role" }));
  await userEvent.click(screen.getByRole("option", { name: "QA Engineer" }));
  await userEvent.type(screen.getByLabelText("Years of experience"), "6");
  await userEvent.click(screen.getByLabelText("Willing to relocate"));
}

describe("add candidate form", () => {
  it("blocks Next while required fields are invalid", async () => {
    renderApp({ path: PATH });

    await userEvent.click(screen.getByRole("button", { name: "Next" }));

    expect(screen.getByText("Full name is required.")).toBeInTheDocument();
    expect(screen.getByLabelText("Full name")).toBeInTheDocument();
  });

  it("keeps values when moving forward and back between steps", async () => {
    renderApp({ path: PATH });
    await fillPersonal();
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    await fillProfessional();

    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByLabelText("Full name")).toHaveValue("Jane Doe");
    expect(screen.getByLabelText("Date of birth")).toHaveValue("1990-05-20");

    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("combobox", { name: "Current role" })).toHaveTextContent("QA Engineer");
    expect(screen.getByLabelText("Years of experience")).toHaveValue(6);
    expect(screen.getByLabelText("Willing to relocate")).toBeChecked();
  });

  it("shows entered values in the review and adds the candidate on submit", async () => {
    renderApp({ path: PATH });
    await fillPersonal();
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    await fillProfessional();
    await userEvent.click(screen.getByRole("button", { name: "Next" }));

    const review = document.getElementById("review-summary");
    expect(review).not.toBeNull();
    expect(within(review as HTMLElement).getByText("jane@example.com")).toBeInTheDocument();

    await userEvent.upload(screen.getByLabelText("Resume"), new File(["cv"], "jane.pdf", { type: "application/pdf" }));
    await userEvent.click(screen.getByRole("button", { name: "Submit" }));

    expect(screen.getByRole("status")).toHaveTextContent("Candidate Jane Doe was added successfully.");
    expect(loadCandidates().some((c) => c.email === "jane@example.com")).toBe(true);
  });

  it("refuses to submit without a resume", async () => {
    renderApp({ path: PATH });
    await fillPersonal();
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    await fillProfessional();
    await userEvent.click(screen.getByRole("button", { name: "Next" }));

    await userEvent.click(screen.getByRole("button", { name: "Submit" }));

    expect(screen.getByRole("alert")).toHaveTextContent("Upload a resume before submitting.");
  });
});
