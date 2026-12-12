import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";

import { App } from "../../App";
import type { ProfileRead, WorkflowDetail, WorkflowRead } from "../../api/types";
import { emptyPage, server } from "../../test/msw";

const PROFILE_RAHUL: ProfileRead = {
  id: "p-1111",
  name: "Rahul Shah - candidate",
  type: "candidate",
  data: { full_name: "Rahul Shah", email: "rahul@example.com" },
  files: {},
  source_document_id: null,
  field_count: 2,
  last_used_at: null,
  created_at: "2026-12-10T10:00:00Z",
  updated_at: "2026-12-10T10:00:00Z",
};

function makeWorkflow(overrides: Partial<WorkflowRead> = {}): WorkflowRead {
  return {
    id: "w-1",
    name: "SauceDemo checkout",
    description: null,
    start_url: "https://www.saucedemo.com/inventory.html",
    credential_id: null,
    profile_id: null,
    schedule_cron: "0 2 * * *",
    is_active: true,
    breaker_tripped: false,
    headed: false,
    modal_handlers: [],
    last_run: {
      id: "r-1",
      status: "success",
      started_at: "2026-12-12T08:00:00Z",
    },
    step_count: 4,
    created_at: "2026-12-10T10:00:00Z",
    updated_at: "2026-12-12T08:00:00Z",
    ...overrides,
  };
}

function renderAtWorkflows() {
  window.history.replaceState(null, "", "/workflows");
  return render(<App />);
}

describe("WorkflowsPage", () => {
  it("shows empty state when no workflows exist", async () => {
    renderAtWorkflows();

    expect(await screen.findByRole("heading", { name: "No workflows yet" })).toBeInTheDocument();
    const newWorkflowLinks = screen.getAllByRole("link", { name: "New workflow" });
    expect(newWorkflowLinks.length).toBeGreaterThanOrEqual(1);
    for (const link of newWorkflowLinks) {
      expect(link).toHaveAttribute("href", "/workflows/new");
    }
  });

  it("shows error state and retries loading workflows", async () => {
    const user = userEvent.setup();
    let shouldFail = true;

    server.use(
      http.get("/api/workflows", () => {
        if (shouldFail) {
          return HttpResponse.json(
            { error: { code: "internal_error", message: "Workflow service unavailable" } },
            { status: 500 },
          );
        }
        return HttpResponse.json(emptyPage([makeWorkflow()]));
      }),
    );

    renderAtWorkflows();

    expect(
      await screen.findByText("Couldn't load workflows", {}, { timeout: 3000 }),
    ).toBeInTheDocument();

    shouldFail = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(await screen.findByRole("link", { name: "SauceDemo checkout" })).toBeInTheDocument();
  });

  it("renders table rows and filters by search, last run status, and schedule", async () => {
    const user = userEvent.setup();
    const workflows: WorkflowRead[] = [
      makeWorkflow({
        id: "w-1",
        name: "SauceDemo checkout",
        start_url: "https://www.saucedemo.com/login",
        schedule_cron: "0 2 * * *",
        last_run: { id: "r-1", status: "success", started_at: "2026-12-12T08:00:00Z" },
      }),
      makeWorkflow({
        id: "w-2",
        name: "Add candidate - mock portal",
        start_url: "https://mock-portal.test/candidates",
        profile_id: PROFILE_RAHUL.id,
        schedule_cron: null,
        last_run: { id: "r-2", status: "failed", started_at: "2026-12-12T09:00:00Z" },
      }),
      makeWorkflow({
        id: "w-3",
        name: "Upload resumes in bulk",
        start_url: "https://mock-portal.test/upload",
        schedule_cron: null,
        last_run: null,
      }),
    ];

    server.use(
      http.get("/api/profiles", () => HttpResponse.json(emptyPage([PROFILE_RAHUL]))),
      http.get("/api/workflows", ({ request }) => {
        const url = new URL(request.url);
        const q = (url.searchParams.get("q") ?? "").toLowerCase();
        const filtered = q
          ? workflows.filter((item) => item.name.toLowerCase().includes(q))
          : workflows;
        return HttpResponse.json(emptyPage(filtered));
      }),
    );

    renderAtWorkflows();

    expect(await screen.findByRole("link", { name: "SauceDemo checkout" })).toBeInTheDocument();
    expect(screen.getByText("www.saucedemo.com")).toBeInTheDocument();
    expect(screen.getByText("Rahul Shah - candidate")).toBeInTheDocument();
    expect(screen.getByText("Daily 02:00")).toBeInTheDocument();
    expect(screen.getByText("Never run")).toBeInTheDocument();

    // Filter by Schedule: Manual
    await user.selectOptions(screen.getByLabelText("Filter by schedule"), "manual");
    expect(screen.queryByRole("link", { name: "SauceDemo checkout" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Add candidate - mock portal" })).toBeInTheDocument();

    // Filter by Last run: Never run
    await user.selectOptions(screen.getByLabelText("Filter by last run"), "never");
    expect(
      screen.queryByRole("link", { name: "Add candidate - mock portal" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Upload resumes in bulk" })).toBeInTheDocument();

    // Reset filters and search
    await user.selectOptions(screen.getByLabelText("Filter by schedule"), "all");
    await user.selectOptions(screen.getByLabelText("Filter by last run"), "all");
    await user.type(screen.getByLabelText("Search workflows"), "SauceDemo");

    await waitFor(() => {
      expect(screen.getByRole("link", { name: "SauceDemo checkout" })).toBeInTheDocument();
      expect(
        screen.queryByRole("link", { name: "Upload resumes in bulk" }),
      ).not.toBeInTheDocument();
    });
  });

  it("toggles active status, resets circuit breaker, duplicates, and runs now", async () => {
    const user = userEvent.setup();
    let workflows: WorkflowRead[] = [
      makeWorkflow({
        id: "w-active",
        name: "SauceDemo checkout",
        is_active: true,
        breaker_tripped: false,
      }),
      makeWorkflow({
        id: "w-tripped",
        name: "Register vendor",
        is_active: false,
        breaker_tripped: true,
        last_run: { id: "r-fail", status: "failed", started_at: "2026-12-12T08:00:00Z" },
      }),
    ];

    let patchedActive: boolean | undefined;

    server.use(
      http.get("/api/workflows", () => HttpResponse.json(emptyPage(workflows))),
      http.patch("/api/workflows/:id", async ({ params, request }) => {
        const body = (await request.json()) as { is_active?: boolean };
        patchedActive = body.is_active;
        workflows = workflows.map((item) =>
          item.id === params.id ? { ...item, is_active: body.is_active ?? item.is_active } : item,
        );
        return HttpResponse.json(workflows.find((item) => item.id === params.id));
      }),
      http.post("/api/workflows/:id/reset-breaker", ({ params }) => {
        workflows = workflows.map((item) =>
          item.id === params.id
            ? { ...item, breaker_tripped: false, is_active: true }
            : item,
        );
        return HttpResponse.json(workflows.find((item) => item.id === params.id));
      }),
      http.post("/api/workflows/:id/duplicate", ({ params }) => {
        const source = workflows.find((item) => item.id === params.id)!;
        const copy: WorkflowDetail = {
          ...source,
          id: "w-copy",
          name: `${source.name} (copy)`,
          schedule_cron: null,
          steps: [],
        };
        workflows = [...workflows, copy];
        return HttpResponse.json(copy, { status: 201 });
      }),
      http.post("/api/workflows/:id/run", () =>
        HttpResponse.json({ run_id: "r-new-123", status: "queued" }, { status: 202 }),
      ),
    );

    renderAtWorkflows();

    expect(await screen.findByRole("link", { name: "SauceDemo checkout" })).toBeInTheDocument();

    // Toggle active
    await user.click(screen.getByRole("switch", { name: "Active status for SauceDemo checkout" }));
    await waitFor(() => {
      expect(patchedActive).toBe(false);
    });

    // Reset breaker
    await user.click(screen.getByRole("button", { name: "Reset breaker" }));
    await waitFor(() => {
      expect(screen.queryByText("Disabled by circuit breaker")).not.toBeInTheDocument();
    });

    // Duplicate via row menu
    await user.click(screen.getByRole("button", { name: "Actions for SauceDemo checkout" }));
    await user.click(screen.getByRole("menuitem", { name: "Duplicate" }));
    expect(
      await screen.findByRole("link", { name: "SauceDemo checkout (copy)" }),
    ).toBeInTheDocument();

    // Run now on Register vendor (now active)
    const vendorRow = screen.getByRole("link", { name: "Register vendor" }).closest("tr")!;
    await user.click(within(vendorRow).getByRole("button", { name: "Run now" }));

    await waitFor(() => {
      expect(window.location.pathname).toBe("/runs/r-new-123");
    });
  });

  it("handles 409 conflict on delete and deletes successfully once resolved", async () => {
    const user = userEvent.setup();
    let hasActiveRun = true;
    let workflows: WorkflowRead[] = [makeWorkflow({ id: "w-del", name: "Checkout flow" })];

    server.use(
      http.get("/api/workflows", () => HttpResponse.json(emptyPage(workflows))),
      http.delete("/api/workflows/:id", ({ params }) => {
        if (hasActiveRun) {
          return HttpResponse.json(
            {
              error: {
                code: "conflict",
                message: "Cannot delete workflow while a run is active",
              },
            },
            { status: 409 },
          );
        }
        workflows = workflows.filter((item) => item.id !== params.id);
        return new HttpResponse(null, { status: 204 });
      }),
    );

    renderAtWorkflows();

    expect(await screen.findByRole("link", { name: "Checkout flow" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Actions for Checkout flow" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));

    const dialog = await screen.findByRole("dialog", { name: "Delete workflow" });
    await user.click(within(dialog).getByRole("button", { name: "Delete workflow" }));

    expect(
      await within(dialog).findByText("Cannot delete workflow while a run is active"),
    ).toBeInTheDocument();

    hasActiveRun = false;
    await user.click(within(dialog).getByRole("button", { name: "Delete workflow" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Delete workflow" })).not.toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "No workflows yet" })).toBeInTheDocument();
    });
  });

  it("paginates workflows and clamps page after deleting the sole item on page 2", async () => {
    const user = userEvent.setup();
    let workflows: WorkflowRead[] = Array.from({ length: 11 }, (_, index) =>
      makeWorkflow({
        id: `w-${index + 1}`,
        name: `Workflow ${String(index + 1).padStart(2, "0")}`,
      }),
    );

    server.use(
      http.get("/api/workflows", ({ request }) => {
        const url = new URL(request.url);
        const page = Number(url.searchParams.get("page") ?? "1");
        const pageSize = Number(url.searchParams.get("page_size") ?? "10");
        const start = (page - 1) * pageSize;
        return HttpResponse.json({
          items: workflows.slice(start, start + pageSize),
          page,
          page_size: pageSize,
          total: workflows.length,
        });
      }),
      http.delete("/api/workflows/:id", ({ params }) => {
        workflows = workflows.filter((item) => item.id !== params.id);
        return new HttpResponse(null, { status: 204 });
      }),
    );

    renderAtWorkflows();

    expect(await screen.findByRole("link", { name: "Workflow 01" })).toBeInTheDocument();
    expect(screen.getByText("Showing 1–10 of 11 workflows")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "2" }));
    expect(await screen.findByRole("link", { name: "Workflow 11" })).toBeInTheDocument();
    expect(screen.getByText("Showing 11–11 of 11 workflows")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Actions for Workflow 11" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete workflow" });
    await user.click(within(dialog).getByRole("button", { name: "Delete workflow" }));

    await waitFor(() => {
      expect(screen.getByText("Showing 1–10 of 10 workflows")).toBeInTheDocument();
      expect(screen.getByRole("link", { name: "Workflow 01" })).toBeInTheDocument();
    });
  });

  it("shows an error toast when toggling workflow active state fails", async () => {
    const user = userEvent.setup();
    server.use(
      http.get("/api/workflows", () =>
        HttpResponse.json(emptyPage([makeWorkflow({ id: "w-err", name: "Order sync" })])),
      ),
      http.patch("/api/workflows/:id", () =>
        HttpResponse.json(
          { error: { code: "internal_error", message: "Database timeout" } },
          { status: 500 },
        ),
      ),
    );

    renderAtWorkflows();

    expect(await screen.findByRole("link", { name: "Order sync" })).toBeInTheDocument();
    await user.click(screen.getByRole("switch", { name: "Active status for Order sync" }));

    expect(await screen.findByText("Couldn't update workflow")).toBeInTheDocument();
    expect(screen.getByText("Database timeout")).toBeInTheDocument();
  });
});
