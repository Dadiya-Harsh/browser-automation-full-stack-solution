import { describe, expect, it } from "vitest";

import type { HealRead, RunRead, WorkflowRead } from "../types";
import { computeOverviewStats } from "./useOverview";

const NOW = new Date("2026-12-12T12:00:00Z");

function makeRun(overrides: Partial<RunRead>): RunRead {
  return {
    id: "run-1",
    workflow_id: "wf-1",
    workflow_name: "Demo",
    status: "success",
    trigger: "manual",
    profile_id: null,
    current_step: null,
    steps_total: 5,
    steps_done: 5,
    healed_count: 0,
    ai_calls: 0,
    pause_reason: null,
    takeover_active: false,
    error: null,
    queued_at: "2026-12-12T10:00:00Z",
    started_at: "2026-12-12T10:00:01Z",
    finished_at: "2026-12-12T10:00:10Z",
    duration_ms: 9000,
    has_trace: true,
    download_count: 0,
    ...overrides,
  };
}

describe("computeOverviewStats", () => {
  it("computes today counts, 7d success rate, heals, and attention items", () => {
    const runs: RunRead[] = [
      makeRun({ id: "r1", status: "success", trigger: "scheduled" }),
      makeRun({ id: "r2", status: "failed", trigger: "manual" }),
      makeRun({
        id: "r3",
        status: "paused",
        current_step: 4,
        pause_reason: "Submit button missing",
        queued_at: "2026-12-11T10:00:00Z",
      }),
    ];
    const workflows: WorkflowRead[] = [
      {
        id: "wf-tripped",
        name: "Tripped flow",
        description: null,
        start_url: "http://mock-portal",
        credential_id: null,
        profile_id: null,
        schedule_cron: "0 * * * *",
        is_active: false,
        breaker_tripped: true,
        headed: false,
        modal_handlers: [],
        last_run: null,
        step_count: 3,
        created_at: "2026-12-10T00:00:00Z",
        updated_at: "2026-12-12T08:00:00Z",
      },
    ];
    const heals: HealRead[] = [
      {
        id: "h1",
        workflow_id: "wf-1",
        workflow_name: "Demo",
        step_id: null,
        step_order: 2,
        step_intent: "Submit",
        run_id: "r1",
        kind: "selector",
        source: "ai",
        old_selector: "#a",
        new_selector: "#b",
        chosen_element: null,
        reason: null,
        confidence: 0.9,
        provider: "groq",
        model: "m",
        prompt_tokens: 10,
        completion_tokens: 5,
        verified: true,
        rejected_reason: null,
        rolled_back: false,
        created_at: "2026-12-12T09:00:00Z",
      },
    ];

    const stats = computeOverviewStats(runs, workflows, heals, NOW);

    expect(stats.runsToday).toBe(2);
    expect(stats.scheduledToday).toBe(1);
    expect(stats.manualToday).toBe(1);
    expect(stats.successRate7d).toBe(0.5);
    expect(stats.heals7d).toBe(1);
    expect(stats.verifiedHeals7d).toBe(1);
    expect(stats.pausedCount).toBe(1);
    expect(stats.attentionCount).toBe(2);
    expect(stats.hasAnyData).toBe(true);
  });
});
