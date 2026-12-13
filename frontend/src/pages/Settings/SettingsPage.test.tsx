import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import type { SettingsRead } from "../../api/types";
import { Toaster } from "../../components/Toaster";
import { ToastProvider } from "../../context/ToastContext";
import { server } from "../../test/msw";
import { SettingsPage } from "./SettingsPage";

const SETTINGS: SettingsRead = {
  limits: {
    max_ai_attempts_per_step: 2,
    max_ai_attempts_per_run: 5,
    breaker_failures_in_a_row: 3,
    max_steps_per_run: 200,
    max_run_minutes: 10,
    takeover_timeout_minutes: 15,
    heal_min_confidence: 0.6,
    pruned_dom_token_budget: 2500,
  },
  ai_providers: [
    { name: "groq", role: "primary", configured: true, model: "llama-3.3-70b", last_error: null },
    { name: "gemini", role: "fallback", configured: false, model: "gemini-2.0", last_error: null },
  ],
  browser: { driver: "chromium" },
};

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter>
          <SettingsPage />
          <Toaster />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

function useSettingsHandler(settings: SettingsRead = SETTINGS) {
  server.use(http.get("/api/settings", () => HttpResponse.json(settings)));
}

describe("SettingsPage", () => {
  it("shows provider chips for connected and missing keys without any key value", async () => {
    useSettingsHandler();
    renderPage();
    expect(await screen.findByText("Connected")).toBeInTheDocument();
    expect(screen.getByText("Missing key")).toBeInTheDocument();
    expect(screen.getByText(/llama-3.3-70b/)).toBeInTheDocument();
    expect(screen.getByText(/Set GEMINI_API_KEY on the server/)).toBeInTheDocument();
  });

  it("shows the account email", async () => {
    useSettingsHandler();
    renderPage();
    expect(await screen.findByText("demo@autofill.local")).toBeInTheDocument();
  });

  it("shows a skeleton while loading and an error with retry", async () => {
    let fail = true;
    server.use(
      http.get("/api/settings", () =>
        fail
          ? HttpResponse.json({ error: { code: "internal_error", message: "Service down" } }, { status: 500 })
          : HttpResponse.json(SETTINGS),
      ),
    );
    const user = userEvent.setup();
    const { container } = renderPage();
    expect(container.querySelectorAll(".animate-pulse").length).toBeGreaterThan(0);
    expect(await screen.findByText("Couldn't load settings")).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("heading", { name: "Limits" })).toBeInTheDocument();
  });

  describe("change password", () => {
    async function fill(user: ReturnType<typeof userEvent.setup>, values: [string, string, string]) {
      await screen.findByLabelText("Current password");
      await user.type(screen.getByLabelText("Current password"), values[0]);
      await user.type(screen.getByLabelText("New password"), values[1]);
      await user.type(screen.getByLabelText("Confirm new password"), values[2]);
      await user.click(screen.getByRole("button", { name: "Update password" }));
    }

    it("rejects a mismatched confirmation", async () => {
      useSettingsHandler();
      const user = userEvent.setup();
      renderPage();
      await fill(user, ["oldpassword", "newpassword1", "different1"]);
      expect(await screen.findByText("Passwords do not match")).toBeInTheDocument();
    });

    it("rejects a password shorter than the backend minimum", async () => {
      useSettingsHandler();
      const user = userEvent.setup();
      renderPage();
      await fill(user, ["oldpassword", "short", "short"]);
      expect(await screen.findByText("Use at least 8 characters")).toBeInTheDocument();
    });

    it("shows a clear message when the current password is wrong", async () => {
      useSettingsHandler();
      server.use(
        http.post("/api/auth/change-password", () =>
          HttpResponse.json({ error: { code: "unauthorized", message: "Current password is incorrect" } }, { status: 401 }),
        ),
      );
      const user = userEvent.setup();
      renderPage();
      await fill(user, ["wrongpass", "newpassword1", "newpassword1"]);
      expect(await screen.findByText("Current password is incorrect")).toBeInTheDocument();
      expect(screen.getByLabelText("New password")).toHaveValue("newpassword1");
    });

    it("sends the new password and clears the form on success", async () => {
      useSettingsHandler();
      const bodies: unknown[] = [];
      server.use(
        http.post("/api/auth/change-password", async ({ request }) => {
          bodies.push(await request.json());
          return new HttpResponse(null, { status: 204 });
        }),
      );
      const user = userEvent.setup();
      renderPage();
      await fill(user, ["oldpassword", "newpassword1", "newpassword1"]);
      expect(await screen.findByText("Password updated")).toBeInTheDocument();
      expect(bodies).toEqual([{ current_password: "oldpassword", new_password: "newpassword1" }]);
      expect(screen.getByLabelText("New password")).toHaveValue("");
    });
  });

  describe("limits", () => {
    it("keeps Save disabled until a value changes and sends only changed fields", async () => {
      useSettingsHandler();
      const bodies: unknown[] = [];
      server.use(
        http.patch("/api/settings", async ({ request }) => {
          bodies.push(await request.json());
          return HttpResponse.json({
            ...SETTINGS,
            limits: { ...SETTINGS.limits, max_ai_attempts_per_run: 15 },
          });
        }),
      );
      const user = userEvent.setup();
      renderPage();

      const save = await screen.findByRole("button", { name: "Save limits" });
      expect(save).toBeDisabled();
      const input = screen.getByLabelText("Max AI attempts per run");
      await user.clear(input);
      await user.type(input, "15");
      expect(save).toBeEnabled();
      await user.click(save);

      await waitFor(() => expect(bodies).toEqual([{ limits: { max_ai_attempts_per_run: 15 } }]));
      expect(await screen.findByText("Limits saved")).toBeInTheDocument();
      await waitFor(() => expect(screen.getByRole("button", { name: "Save limits" })).toBeDisabled());
    });

    it("hides advanced fields until expanded", async () => {
      useSettingsHandler();
      const user = userEvent.setup();
      renderPage();
      await screen.findByRole("heading", { name: "Limits" });
      expect(screen.queryByLabelText("Max steps per run")).not.toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Advanced" }));
      expect(screen.getByLabelText("Max steps per run")).toHaveValue(200);
      expect(screen.getByLabelText("Pruned page size")).toHaveValue(2500);
    });

    it("shows a 422 message under the offending field", async () => {
      useSettingsHandler();
      server.use(
        http.patch("/api/settings", () =>
          HttpResponse.json(
            {
              error: {
                code: "validation_error",
                message: "limits.max_ai_attempts_per_step: must be at most 5",
                details: {
                  field: "limits.max_ai_attempts_per_step",
                  errors: [{ field: "limits.max_ai_attempts_per_step", message: "must be at most 5" }],
                },
              },
            },
            { status: 422 },
          ),
        ),
      );
      const user = userEvent.setup();
      renderPage();
      const input = await screen.findByLabelText("Max AI attempts per step");
      await user.clear(input);
      await user.type(input, "9");
      await user.click(screen.getByRole("button", { name: "Save limits" }));
      expect(await screen.findByText("must be at most 5")).toBeInTheDocument();
      expect(input).toHaveValue(9);
    });

    it("reset to defaults sends null for every limit", async () => {
      useSettingsHandler();
      const bodies: Array<{ limits: Record<string, unknown> }> = [];
      server.use(
        http.patch("/api/settings", async ({ request }) => {
          bodies.push((await request.json()) as { limits: Record<string, unknown> });
          return HttpResponse.json(SETTINGS);
        }),
      );
      const user = userEvent.setup();
      renderPage();
      await user.click(await screen.findByRole("button", { name: "Reset to defaults" }));
      await waitFor(() => expect(bodies).toHaveLength(1));
      const limits = bodies[0]?.limits ?? {};
      expect(Object.keys(limits)).toHaveLength(8);
      expect(Object.values(limits).every((value) => value === null)).toBe(true);
    });
  });
});
