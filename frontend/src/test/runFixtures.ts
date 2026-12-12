import type { HealRead, RunDetail, RunRead, RunStepDetail, RunStepRead } from "../api/types";

export function makeRun(overrides: Partial<RunRead> = {}): RunRead {
  return {
    id: "r1111111-0000-0000-0000-000000000001",
    workflow_id: "w-1",
    workflow_name: "Add candidate - mock portal",
    status: "success",
    trigger: "manual",
    profile_id: null,
    current_step: null,
    steps_total: 2,
    steps_done: 2,
    healed_count: 0,
    ai_calls: 0,
    pause_reason: null,
    takeover_active: false,
    error: null,
    queued_at: "2026-12-12T10:00:00Z",
    started_at: "2026-12-12T10:00:02Z",
    finished_at: "2026-12-12T10:01:00Z",
    duration_ms: 58000,
    has_trace: false,
    download_count: 0,
    ...overrides,
  };
}

export function makeStep(overrides: Partial<RunStepRead> = {}): RunStepRead {
  return {
    id: "rs-1",
    step_id: "s-1",
    order: 1,
    action: "click",
    intent: "Submit button",
    status: "passed",
    used_selector: "#save",
    value_preview: null,
    started_at: "2026-12-12T10:00:03Z",
    duration_ms: 1200,
    attempts: [],
    error: null,
    has_screenshot: true,
    has_dom: true,
    heal_id: null,
    ...overrides,
  };
}

export function makeRunDetail(
  overrides: Partial<RunDetail> = {},
  steps: RunStepRead[] = [makeStep()],
): RunDetail {
  return { ...makeRun(), steps, ...overrides };
}

export function makeHeal(overrides: Partial<HealRead> = {}): HealRead {
  return {
    id: "h-1",
    workflow_id: "w-1",
    workflow_name: "Add candidate - mock portal",
    step_id: "s-1",
    step_order: 4,
    step_intent: "Email field",
    run_id: "r1111111-0000-0000-0000-000000000001",
    kind: "selector",
    source: "ai",
    old_selector: "input#email",
    new_selector: 'input[type="email"]',
    chosen_element: null,
    reason: "Only email-type input in the form.",
    confidence: 0.86,
    provider: "groq",
    model: "llama-3.3-70b",
    prompt_tokens: 1200,
    completion_tokens: 80,
    verified: true,
    rejected_reason: null,
    rolled_back: false,
    created_at: "2026-12-12T10:00:14Z",
    ...overrides,
  };
}

export function makeStepDetail(overrides: Partial<RunStepDetail> = {}): RunStepDetail {
  return { ...makeStep(), error_detail: null, page_url: null, heal: null, ...overrides };
}
