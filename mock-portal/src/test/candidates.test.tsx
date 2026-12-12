import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CSV_FILE_NAME, CSV_MIME, PAGE_SIZE, ROUTES } from "../config";
import { loadCandidates } from "../lib/candidates";
import { buildCsv } from "../lib/csv";
import type { Candidate } from "../lib/types";
import { renderApp } from "./renderApp";

const PATH = `${ROUTES.candidates}?modal=0`;
const SEED_TOTAL = 23;

function bodyRowCount(): number {
  return screen.getAllByRole("row").length - 1;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("candidates table", () => {
  it("shows one page of rows and moves between pages", async () => {
    renderApp({ path: PATH });

    expect(bodyRowCount()).toBe(PAGE_SIZE);
    expect(screen.getByText("Page 1 of 3")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();

    await userEvent.click(screen.getByRole("button", { name: "Next page" }));
    await userEvent.click(screen.getByRole("button", { name: "Next page" }));

    expect(screen.getByText("Page 3 of 3")).toBeInTheDocument();
    expect(bodyRowCount()).toBe(SEED_TOTAL - 2 * PAGE_SIZE);
    expect(screen.getByRole("button", { name: "Next page" })).toBeDisabled();
  });

  it("filters rows by the search text and resets to page 1", async () => {
    renderApp({ path: PATH });
    const target = loadCandidates()[0] as Candidate;

    await userEvent.click(screen.getByRole("button", { name: "Next page" }));
    await userEvent.type(screen.getByLabelText("Search candidates"), target.email);

    expect(bodyRowCount()).toBe(1);
    expect(screen.getByText("Page 1 of 1")).toBeInTheDocument();
  });

  it("shows an empty state when nothing matches", async () => {
    renderApp({ path: PATH });

    await userEvent.type(screen.getByLabelText("Search candidates"), "zzz-no-match");

    expect(screen.getByText("No candidates match your search.")).toBeInTheDocument();
  });
});

describe("CSV export", () => {
  const candidate: Candidate = {
    id: "c1",
    fullName: 'Ann "AJ" Lee',
    email: "ann@example.com",
    phone: "555-0100",
    dateOfBirth: "1990-01-01",
    currentRole: "Designer",
    yearsOfExperience: "4",
    skills: "Figma, Research",
    noticePeriodDays: "30",
    willingToRelocate: true,
    resumeFileName: "ann.pdf",
  };

  it("builds a header row and escapes quotes and commas", () => {
    const lines = buildCsv([candidate]).split("\n");

    expect(lines[0]).toBe("Name,Email,Phone,Role,Experience (years),Skills,Notice (days),Relocate");
    expect(lines[1]).toBe('"Ann ""AJ"" Lee",ann@example.com,555-0100,Designer,4,"Figma, Research",30,Yes');
  });

  it("downloads the filtered rows as a CSV file", async () => {
    const createObjectURL = vi.fn<(blob: Blob) => string>(() => "blob:test");
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
    let downloadName = "";
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      downloadName = this.download;
    });
    renderApp({ path: PATH });

    await userEvent.click(screen.getByRole("button", { name: "Export CSV" }));

    const blob = createObjectURL.mock.calls[0]?.[0] as Blob;
    expect(blob.type).toBe(CSV_MIME);
    expect(blob.size).toBe(new Blob([buildCsv(loadCandidates())]).size);
    expect(downloadName).toBe(CSV_FILE_NAME);
  });
});
