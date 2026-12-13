import type { SettingsLimitKey } from "../../api/types";

export type LimitField = {
  key: SettingsLimitKey;
  label: string;
  hint: string;
  unit: string;
  step: string;
  advanced: boolean;
};

export const LIMIT_FIELDS: LimitField[] = [
  {
    key: "max_ai_attempts_per_step",
    label: "Max AI attempts per step",
    hint: "After this, the run pauses for a human. 0 turns AI healing off.",
    unit: "attempts",
    step: "1",
    advanced: false,
  },
  {
    key: "max_ai_attempts_per_run",
    label: "Max AI attempts per run",
    hint: "Stops one broken site from using up tokens",
    unit: "attempts",
    step: "1",
    advanced: false,
  },
  {
    key: "breaker_failures_in_a_row",
    label: "Circuit breaker threshold",
    hint: "Consecutive failures before a workflow is disabled",
    unit: "failed runs",
    step: "1",
    advanced: false,
  },
  {
    key: "takeover_timeout_minutes",
    label: "Takeover timeout",
    hint: "A paused run is cancelled if nobody responds",
    unit: "minutes",
    step: "any",
    advanced: false,
  },
  {
    key: "max_steps_per_run",
    label: "Max steps per run",
    hint: "A run stops when it passes this many steps",
    unit: "steps",
    step: "1",
    advanced: true,
  },
  {
    key: "max_run_minutes",
    label: "Max run time",
    hint: "A run is stopped when it takes longer than this",
    unit: "minutes",
    step: "any",
    advanced: true,
  },
  {
    key: "heal_min_confidence",
    label: "Heal confidence",
    hint: "Minimum AI confidence (0 to 1) before a new selector is accepted",
    unit: "0 to 1",
    step: "any",
    advanced: true,
  },
  {
    key: "pruned_dom_token_budget",
    label: "Pruned page size",
    hint: "Token budget for the page snapshot sent to the AI",
    unit: "tokens",
    step: "1",
    advanced: true,
  },
];
