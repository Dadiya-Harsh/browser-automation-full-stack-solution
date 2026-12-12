import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";

import { App } from "../../App";
import { emptyPage, server } from "../../test/msw";
import { makeRun } from "../../test/runFixtures";

function renderRuns() {
  window.history.replaceState(null, "", "/runs");
  return render(<App />);
}

describe("RunsPage", () => {
  it("shows the empty state when there are no runs", async () => {
    renderRuns();
    expect(await screen.findByRole("heading", { name: "No runs yet" })).toBeInTheDocument();
  });

  it("shows an error state and retries", async () => {
    const user = userEvent.setup();
    let shouldFail = true;
    server.use(
      http.get("/api/runs", () =>
        shouldFail
          ? HttpResponse.json({ error: { code: "boom", message: "Runs down" } }, { status: 500 })
          : HttpResponse.json(emptyPage([makeRun()])),
      ),
    );
    renderRuns();
    expect(await screen.findByText("Couldn't load runs", {}, { timeout: 3000 })).toBeInTheDocument();
    shouldFail = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("table", { name: "Runs" })).toBeInTheDocument();
  });

  it("lists runs and sends filters to the API", async () => {
    const user = userEvent.setup();
    const seen: URLSearchParams[] = [];
    server.use(
      http.get("/api/runs", ({ request }) => {
        seen.push(new URL(request.url).searchParams);
        return HttpResponse.json(emptyPage([makeRun({ status: "failed", healed_count: 2 })]));
      }),
    );
    renderRuns();
    expect(await screen.findByText("Add candidate - mock portal")).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText("Filter by status"), "failed");
    await user.selectOptions(screen.getByLabelText("Filter by trigger"), "scheduled");
    await user.type(screen.getByLabelText("Search runs"), "add");

    await screen.findByText("Add candidate - mock portal");
    const last = seen[seen.length - 1];
    expect(last?.get("status")).toBe("failed");
    expect(last?.get("trigger")).toBe("scheduled");
    expect(last?.get("q")).toBe("add");
  });

  it("shows the no-match empty state with a clear button when filters hide everything", async () => {
    const user = userEvent.setup();
    renderRuns();
    await screen.findByRole("heading", { name: "No runs yet" });
    await user.selectOptions(screen.getByLabelText("Filter by status"), "paused");
    expect(await screen.findByRole("heading", { name: "No matching runs" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(await screen.findByRole("heading", { name: "No runs yet" })).toBeInTheDocument();
  });
});
