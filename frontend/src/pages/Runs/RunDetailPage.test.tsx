import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

import { App } from "../../App";
import { LIVE_TICKET_REFRESH_MARGIN_MS, RUN_POLL_INTERVAL_MS } from "../../api/hooks/useRuns";
import type { RunDetail } from "../../api/types";
import { server } from "../../test/msw";
import { makeHeal, makeRunDetail, makeStep, makeStepDetail } from "../../test/runFixtures";

const RUN_ID = "r1111111-0000-0000-0000-000000000001";

function renderRun() {
  window.history.replaceState(null, "", `/runs/${RUN_ID}`);
  return render(<App />);
}

function useRunHandlers(run: RunDetail, stepDetail = makeStepDetail()) {
  server.use(
    http.get(`/api/runs/${RUN_ID}`, () => HttpResponse.json(run)),
    http.get("/api/run-steps/:id", () => HttpResponse.json(stepDetail)),
    http.get("/api/run-steps/:id/pruned-dom", () =>
      HttpResponse.json({ token_estimate: 5, element_count: 1, lines: ['[1] button#save "Save"'] }),
    ),
  );
}

const pausedRun = makeRunDetail({
  status: "paused",
  current_step: 1,
  pause_reason: "Could not find the Submit button after 2 AI attempts",
  finished_at: null,
  duration_ms: null,
});

afterEach(() => {
  vi.useRealTimers();
});

describe("RunDetailPage", () => {
  it("shows an error state and retries", async () => {
    const user = userEvent.setup();
    let fail = true;
    server.use(
      http.get(`/api/runs/${RUN_ID}`, () =>
        fail
          ? HttpResponse.json({ error: { code: "not_found", message: "No such run" } }, { status: 404 })
          : HttpResponse.json(makeRunDetail()),
      ),
      http.get("/api/run-steps/:id", () => HttpResponse.json(makeStepDetail())),
    );
    renderRun();
    expect(await screen.findByText("Couldn't load run", {}, { timeout: 3000 })).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("list", { name: "Run steps" })).toBeInTheDocument();
  });

  it("shows an empty state for a run with no steps", async () => {
    useRunHandlers(makeRunDetail({}, []));
    renderRun();
    expect(await screen.findByRole("heading", { name: "No steps yet" })).toBeInTheDocument();
  });

  it("renders the timeline and step tabs, with the error tab preferring error_detail", async () => {
    const user = userEvent.setup();
    useRunHandlers(
      makeRunDetail({ status: "failed" }, [makeStep({ status: "failed", error: "short" })]),
      makeStepDetail({ status: "failed", error: "short", error_detail: "TimeoutError: long detail" }),
    );
    renderRun();

    await screen.findByRole("list", { name: "Run steps" });
    await user.click(await screen.findByRole("tab", { name: "Error" }));
    expect(screen.getByText("TimeoutError: long detail")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Screenshot" }));
    const img = screen.getByRole("img", { name: /Screenshot of step 1/ });
    expect(img).toHaveAttribute("src", "/api/run-steps/rs-1/screenshot");
  });

  it("shows an empty message, not an error, when a passed step has no pruned DOM", async () => {
    const user = userEvent.setup();
    useRunHandlers(makeRunDetail({ status: "success" }, [makeStep({ status: "passed" })]));
    server.use(
      http.get("/api/run-steps/:id/pruned-dom", () =>
        HttpResponse.json(
          { error: { code: "not_found", message: "Pruned DOM not found", details: null } },
          { status: 404 },
        ),
      ),
    );
    renderRun();

    await user.click(await screen.findByRole("tab", { name: "Pruned DOM" }));
    expect(await screen.findByText(/No pruned DOM was saved for this step/)).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load pruned DOM")).not.toBeInTheDocument();
  });

  it("shows ordered attempts, heal diff, and pruned DOM; raw DOM is only a download link", async () => {
    const user = userEvent.setup();
    const heal = makeHeal();
    useRunHandlers(
      makeRunDetail({ status: "success", healed_count: 1 }, [
        makeStep({ status: "healed", heal_id: heal.id }),
      ]),
      makeStepDetail({
        status: "healed",
        heal,
        attempts: [
          { kind: "selector", selector: "input#email", result: "not_found" },
          { kind: "ai_heal", selector: 'input[type="email"]', result: "passed", heal_id: heal.id },
        ],
      }),
    );
    const { container } = renderRun();

    const attempts = await screen.findByRole("list", { name: "Attempts" });
    const items = within(attempts).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("selector");
    expect(items[1]).toHaveTextContent("ai_heal");

    await user.click(screen.getByRole("tab", { name: "Heal diff" }));
    expect(screen.getByText("input#email")).toBeInTheDocument();
    expect(screen.getByText("Only email-type input in the form.")).toBeInTheDocument();
    expect(screen.getByText("86%")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Pruned DOM" }));
    expect(await screen.findByLabelText("Pruned DOM")).toHaveTextContent('[1] button#save "Save"');
    const link = screen.getByRole("link", { name: "Download raw DOM" });
    expect(link).toHaveAttribute("href", "/api/run-steps/rs-1/dom");
    expect(link).toHaveAttribute("download");
    expect(container.querySelector("iframe")).toBeNull();
  });

  it("shows the paused banner, takes over, and sends the resume body", async () => {
    const user = userEvent.setup();
    let takeoverCalls = 0;
    let resumeBody: unknown = null;
    let takeoverActive = false;
    useRunHandlers(pausedRun);
    server.use(
      http.get(`/api/runs/${RUN_ID}`, () =>
        HttpResponse.json({ ...pausedRun, takeover_active: takeoverActive }),
      ),
      http.get(`/api/runs/${RUN_ID}/live`, () =>
        HttpResponse.json({
          ws_url: "/vnc/websockify?ticket=lv_abc",
          view_only: !takeoverActive,
          expires_at: "2026-12-12T11:00:00Z",
        }),
      ),
      http.post(`/api/runs/${RUN_ID}/takeover`, () => {
        takeoverCalls += 1;
        takeoverActive = true;
        return HttpResponse.json({ ...pausedRun, takeover_active: true });
      }),
      http.post(`/api/runs/${RUN_ID}/resume`, async ({ request }) => {
        resumeBody = await request.json();
        return HttpResponse.json({ ...pausedRun, status: "running" });
      }),
    );
    renderRun();

    expect(
      await screen.findByText("Could not find the Submit button after 2 AI attempts"),
    ).toBeInTheDocument();
    const frame = await screen.findByTitle("Live browser");
    expect(frame.getAttribute("src")).toContain("/vnc/vnc.html?");
    expect(frame.getAttribute("src")).toContain("ticket=lv_abc");
    expect(frame.getAttribute("src")).toContain("view_only=true");

    await user.click(screen.getByRole("button", { name: "Take over" }));
    expect(await screen.findByText("You are controlling the browser")).toBeInTheDocument();
    expect(takeoverCalls).toBe(1);

    await user.click(screen.getByRole("button", { name: "Resume run" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("switch", { name: "Mark step done" }));
    await user.type(within(dialog).getByLabelText("New selector (optional)"), "#save-btn");
    await user.click(within(dialog).getByRole("button", { name: "Resume run" }));

    await screen.findByText("Run resumed");
    expect(resumeBody).toEqual({ mark_step_done: true, new_selector: "#save-btn" });
  });

  it("polls while the run is active and stops once it finishes", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let calls = 0;
    useRunHandlers(makeRunDetail());
    server.use(
      http.get(`/api/runs/${RUN_ID}`, () => {
        calls += 1;
        return HttpResponse.json(
          makeRunDetail({ status: calls < 3 ? "running" : "success" }),
        );
      }),
    );
    renderRun();
    await screen.findByRole("list", { name: "Run steps" });
    expect(calls).toBe(1);

    await act(() => vi.advanceTimersByTimeAsync(RUN_POLL_INTERVAL_MS));
    await act(() => vi.advanceTimersByTimeAsync(RUN_POLL_INTERVAL_MS));
    expect(calls).toBe(3);

    await act(() => vi.advanceTimersByTimeAsync(RUN_POLL_INTERVAL_MS * 3));
    expect(calls).toBe(3);
  });

  describe("paused run controls", () => {
    const conflict = () =>
      HttpResponse.json(
        { error: { code: "conflict", message: "Run is not paused" } },
        { status: 409 },
      );

    function usePausedHandlers() {
      let detailCalls = 0;
      useRunHandlers(pausedRun);
      server.use(
        http.get(`/api/runs/${RUN_ID}`, () => {
          detailCalls += 1;
          return HttpResponse.json(pausedRun);
        }),
        http.get(`/api/runs/${RUN_ID}/live`, () =>
          HttpResponse.json({
            ws_url: "/vnc/websockify?ticket=lv_abc",
            view_only: true,
            expires_at: "2099-12-12T11:00:00Z",
          }),
        ),
      );
      return () => detailCalls;
    }

    it("reloads the run and says it is no longer paused on a 409 takeover", async () => {
      const user = userEvent.setup();
      const detailCalls = usePausedHandlers();
      server.use(http.post(`/api/runs/${RUN_ID}/takeover`, conflict));
      renderRun();

      await user.click(await screen.findByRole("button", { name: "Take over" }));
      expect(await screen.findByText("This run is no longer paused")).toBeInTheDocument();
      await vi.waitFor(() => expect(detailCalls()).toBeGreaterThan(1));
    });

    it("closes the resume modal, reloads the run and explains a 409 resume", async () => {
      const user = userEvent.setup();
      const detailCalls = usePausedHandlers();
      server.use(http.post(`/api/runs/${RUN_ID}/resume`, conflict));
      renderRun();

      await user.click(await screen.findByRole("button", { name: "Resume run" }));
      const dialog = await screen.findByRole("dialog");
      await user.click(within(dialog).getByRole("button", { name: "Resume run" }));

      expect(await screen.findByText("This run is no longer paused")).toBeInTheDocument();
      expect(screen.queryByRole("dialog")).toBeNull();
      await vi.waitFor(() => expect(detailCalls()).toBeGreaterThan(1));
    });

    it("resets the resume form each time the modal opens", async () => {
      const user = userEvent.setup();
      usePausedHandlers();
      renderRun();

      await user.click(await screen.findByRole("button", { name: "Resume run" }));
      let dialog = await screen.findByRole("dialog");
      await user.type(within(dialog).getByLabelText("New selector (optional)"), "#old");
      await user.click(within(dialog).getByRole("switch", { name: "Mark step done" }));
      await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

      await user.click(screen.getByRole("button", { name: "Resume run" }));
      dialog = await screen.findByRole("dialog");
      expect(within(dialog).getByLabelText("New selector (optional)")).toHaveValue("");
      expect(within(dialog).getByRole("switch", { name: "Mark step done" })).toHaveAttribute(
        "aria-checked",
        "false",
      );
    });

    it("sends the live iframe without a referrer", async () => {
      usePausedHandlers();
      renderRun();
      const frame = await screen.findByTitle("Live browser");
      expect(frame).toHaveAttribute("referrerpolicy", "no-referrer");
    });
  });

  it("asks for confirmation before cancelling a run", async () => {
    const user = userEvent.setup();
    let cancelCalls = 0;
    useRunHandlers(makeRunDetail({ status: "running" }));
    server.use(
      http.post(`/api/runs/${RUN_ID}/cancel`, () => {
        cancelCalls += 1;
        return HttpResponse.json(makeRunDetail({ status: "cancelled" }));
      }),
    );
    renderRun();

    await user.click(await screen.findByRole("button", { name: "Cancel run" }));
    const dialog = await screen.findByRole("dialog");
    expect(cancelCalls).toBe(0);

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(cancelCalls).toBe(0);

    await user.click(screen.getByRole("button", { name: "Cancel run" }));
    await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel run" }));
    await screen.findByText("Run cancelled");
    expect(cancelCalls).toBe(1);
  });

  it("refetches the step detail while the run is active", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let stepCalls = 0;
    useRunHandlers(makeRunDetail({ status: "running" }));
    server.use(
      http.get("/api/run-steps/:id", () => {
        stepCalls += 1;
        return HttpResponse.json(makeStepDetail());
      }),
    );
    renderRun();
    await screen.findByRole("region", { name: "Step detail" });
    expect(stepCalls).toBe(1);

    await act(() => vi.advanceTimersByTimeAsync(RUN_POLL_INTERVAL_MS));
    expect(stepCalls).toBe(2);
  });

  it("re-issues the live ticket before it expires and reloads the iframe", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let tickets = 0;
    useRunHandlers(pausedRun);
    server.use(
      http.get(`/api/runs/${RUN_ID}/live`, () => {
        tickets += 1;
        return HttpResponse.json({
          ws_url: `/vnc/websockify?ticket=lv_${tickets}`,
          view_only: true,
          expires_at: new Date(Date.now() + LIVE_TICKET_REFRESH_MARGIN_MS + 5000).toISOString(),
        });
      }),
    );
    renderRun();
    const frame = await screen.findByTitle("Live browser");
    expect(frame.getAttribute("src")).toContain("ticket=lv_1");

    await act(() => vi.advanceTimersByTimeAsync(6000));
    expect(tickets).toBe(2);
    expect(screen.getByTitle("Live browser").getAttribute("src")).toContain("ticket=lv_2");
  });
});
