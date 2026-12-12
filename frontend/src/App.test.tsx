import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { App } from "./App";
import type { HealRead, RunRead, WorkflowRead } from "./api/types";
import { TEST_USER, emptyPage, server } from "./test/msw";

const FROZEN_NOW = new Date("2026-12-12T12:00:00Z");

function unauthenticatedMe() {
  return http.get("/api/auth/me", () =>
    HttpResponse.json(
      { error: { code: "unauthorized", message: "Not authenticated" } },
      { status: 401 },
    ),
  );
}

describe("Dashboard shell", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("redirects unauthenticated users to the sign-in screen", async () => {
    server.use(unauthenticatedMe());

    render(<App />);

    expect(
      await screen.findByRole("heading", { name: "Sign in to AutoFill Agent" }),
    ).toBeInTheDocument();
  });

  it("fills demo credentials and signs in to the empty onboarding overview", async () => {
    const user = userEvent.setup();
    let signedIn = false;

    server.use(
      http.get("/api/auth/me", () => {
        if (!signedIn) {
          return HttpResponse.json(
            { error: { code: "unauthorized", message: "Not authenticated" } },
            { status: 401 },
          );
        }
        return HttpResponse.json(TEST_USER);
      }),
      http.post("/api/auth/login", () => {
        signedIn = true;
        return HttpResponse.json({ user: TEST_USER });
      }),
    );

    render(<App />);

    const fillButton = await screen.findByRole("button", { name: "Fill demo credentials" });
    await user.click(fillButton);
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(
      await screen.findByRole("heading", { name: "Set up your first automation" }),
    ).toBeInTheDocument();
    expect(screen.getByText("No runs yet")).toBeInTheDocument();
  });

  it("shows an error alert and preserves input when login fails", async () => {
    const user = userEvent.setup();
    server.use(
      unauthenticatedMe(),
      http.post("/api/auth/login", () =>
        HttpResponse.json(
          { error: { code: "unauthorized", message: "Invalid email or password" } },
          { status: 401 },
        ),
      ),
    );

    render(<App />);

    const emailInput = await screen.findByLabelText("Email");
    const passwordInput = screen.getByLabelText("Password");
    await user.type(emailInput, "alex@example.com");
    await user.type(passwordInput, "wrong-password");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(
      await screen.findByText("Wrong email or password. Check both and try again."),
    ).toBeInTheDocument();
    expect(emailInput).toHaveValue("alex@example.com");
    expect(passwordInput).toHaveValue("wrong-password");
  });

  it("renders populated overview metrics, paused attention items, and recent runs", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(FROZEN_NOW);

    const nowIso = FROZEN_NOW.toISOString();
    const pausedRun: RunRead = {
      id: "r1042000-0000-0000-0000-000000000001",
      workflow_id: "w0000000-0000-0000-0000-000000000001",
      workflow_name: "Add candidate - mock portal",
      status: "paused",
      trigger: "manual",
      profile_id: null,
      current_step: 6,
      steps_total: 9,
      steps_done: 5,
      healed_count: 1,
      ai_calls: 2,
      pause_reason: "Could not find the Submit button",
      takeover_active: false,
      error: null,
      queued_at: nowIso,
      started_at: nowIso,
      finished_at: null,
      duration_ms: null,
      has_trace: false,
      download_count: 0,
    };
    const workflow: WorkflowRead = {
      id: "w0000000-0000-0000-0000-000000000001",
      name: "Add candidate - mock portal",
      description: null,
      start_url: "http://mock-portal/login",
      credential_id: null,
      profile_id: null,
      schedule_cron: "0 14 * * *",
      is_active: true,
      breaker_tripped: false,
      headed: false,
      modal_handlers: [],
      last_run: null,
      step_count: 9,
      created_at: nowIso,
      updated_at: nowIso,
    };
    const heal: HealRead = {
      id: "h0000000-0000-0000-0000-000000000001",
      workflow_id: workflow.id,
      workflow_name: workflow.name,
      step_id: null,
      step_order: 3,
      step_intent: "Email field",
      run_id: pausedRun.id,
      kind: "selector",
      source: "ai",
      old_selector: "#email",
      new_selector: "#candidate-email",
      chosen_element: null,
      reason: "Renamed ID",
      confidence: 0.9,
      provider: "groq",
      model: "llama",
      prompt_tokens: 100,
      completion_tokens: 20,
      verified: true,
      rejected_reason: null,
      rolled_back: false,
      created_at: nowIso,
    };

    server.use(
      http.get("/api/runs", () => HttpResponse.json(emptyPage([pausedRun]))),
      http.get("/api/workflows", () => HttpResponse.json(emptyPage([workflow]))),
      http.get("/api/heals", () => HttpResponse.json(emptyPage([heal]))),
    );

    render(<App />);

    expect(await screen.findByText("Needs attention")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Take over" })).toBeInTheDocument();
    expect(screen.getByText("Worker online")).toBeInTheDocument();
    expect(screen.getByText("AI providers healthy")).toBeInTheDocument();
    expect(screen.getByLabelText("1 paused runs")).toHaveTextContent("1");
    expect(screen.getByText(/Could not find the Submit button/)).toBeInTheDocument();
  });

  it("shows an error state and retries loading overview", async () => {
    const user = userEvent.setup();
    let shouldFail = true;

    server.use(
      http.get("/api/runs", ({ request }) => {
        const url = new URL(request.url);
        if (shouldFail && url.searchParams.get("status") !== "paused") {
          return HttpResponse.json(
            { error: { code: "internal_error", message: "The API did not respond" } },
            { status: 503 },
          );
        }
        return HttpResponse.json(emptyPage<RunRead>());
      }),
    );

    render(<App />);

    expect(
      await screen.findByText("Couldn't load overview", {}, { timeout: 3000 }),
    ).toBeInTheDocument();

    shouldFail = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(
      await screen.findByRole("heading", { name: "Set up your first automation" }),
    ).toBeInTheDocument();
  });

  it("toggles dark mode, navigates via quick search, and signs out", async () => {
    const user = userEvent.setup();
    let loggedOut = false;

    const workflow: WorkflowRead = {
      id: "w0000000-0000-0000-0000-000000000099",
      name: "SauceDemo checkout",
      description: null,
      start_url: "https://saucedemo.com",
      credential_id: null,
      profile_id: null,
      schedule_cron: null,
      is_active: true,
      breaker_tripped: false,
      headed: false,
      modal_handlers: [],
      last_run: null,
      step_count: 4,
      created_at: "2026-12-10T10:00:00Z",
      updated_at: "2026-12-10T10:00:00Z",
    };

    server.use(
      http.get("/api/auth/me", () => {
        if (loggedOut) {
          return HttpResponse.json(
            { error: { code: "unauthorized", message: "Not authenticated" } },
            { status: 401 },
          );
        }
        return HttpResponse.json(TEST_USER);
      }),
      http.get("/api/workflows", () => HttpResponse.json(emptyPage([workflow]))),
      http.post("/api/auth/logout", () => {
        loggedOut = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );

    render(<App />);

    const themeButton = await screen.findByRole("button", { name: "Switch to dark theme" });
    await user.click(themeButton);
    expect(document.documentElement.classList.contains("dark")).toBe(true);

    await user.keyboard("{Control>}k{/Control}");
    expect(await screen.findByRole("dialog", { name: "Quick search" })).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: /SauceDemo checkout/i }));
    expect(await screen.findByRole("heading", { name: "Workflow editor" })).toBeInTheDocument();

    const userMenuButton = screen.getByRole("button", { name: /demo@autofill\.local/i });
    await user.click(userMenuButton);
    await user.click(screen.getByRole("menuitem", { name: "Sign out" }));

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Sign in to AutoFill Agent" }),
      ).toBeInTheDocument();
    });
  });
});
