import { z } from "zod";

import type { SettingsLimitKey, SettingsLimits } from "../../api/types";
import { LIMIT_FIELDS } from "./limitFields";

const numberText = z
  .string()
  .trim()
  .min(1, "Enter a number")
  .refine((value) => Number.isFinite(Number(value)), "Enter a number");

export const limitsSchema = z.object({
  max_ai_attempts_per_step: numberText,
  max_ai_attempts_per_run: numberText,
  breaker_failures_in_a_row: numberText,
  max_steps_per_run: numberText,
  max_run_minutes: numberText,
  takeover_timeout_minutes: numberText,
  heal_min_confidence: numberText,
  pruned_dom_token_budget: numberText,
});

export type LimitsFormValues = z.infer<typeof limitsSchema>;

export function limitsToFormValues(limits: SettingsLimits): LimitsFormValues {
  return {
    max_ai_attempts_per_step: String(limits.max_ai_attempts_per_step),
    max_ai_attempts_per_run: String(limits.max_ai_attempts_per_run),
    breaker_failures_in_a_row: String(limits.breaker_failures_in_a_row),
    max_steps_per_run: String(limits.max_steps_per_run),
    max_run_minutes: String(limits.max_run_minutes),
    takeover_timeout_minutes: String(limits.takeover_timeout_minutes),
    heal_min_confidence: String(limits.heal_min_confidence),
    pruned_dom_token_budget: String(limits.pruned_dom_token_budget),
  };
}

/** Only fields whose value differs from the saved one, so unchanged overrides stay untouched. */
export function changedLimits(
  values: Partial<Record<SettingsLimitKey, string | undefined>>,
  saved: SettingsLimits,
): Partial<Record<SettingsLimitKey, number>> {
  const changed: Partial<Record<SettingsLimitKey, number>> = {};
  for (const { key } of LIMIT_FIELDS) {
    const raw = values[key]?.trim();
    if (raw === undefined || raw === "" || !Number.isFinite(Number(raw))) {
      continue;
    }
    if (Number(raw) !== saved[key]) {
      changed[key] = Number(raw);
    }
  }
  return changed;
}

export function resetPatch(): Record<SettingsLimitKey, null> {
  const patch = {} as Record<SettingsLimitKey, null>;
  for (const { key } of LIMIT_FIELDS) {
    patch[key] = null;
  }
  return patch;
}

const LIMIT_KEYS = new Set<string>(LIMIT_FIELDS.map((field) => field.key));

/** Reads `details.errors` from the API's 422 envelope into a per-limit message map. */
export function limitErrorsFromDetails(
  details: Record<string, unknown> | null,
): Partial<Record<SettingsLimitKey, string>> {
  const result: Partial<Record<SettingsLimitKey, string>> = {};
  const errors = details?.errors;
  if (!Array.isArray(errors)) {
    return result;
  }
  for (const entry of errors as unknown[]) {
    if (typeof entry !== "object" || entry === null) {
      continue;
    }
    const { field, message } = entry as { field?: unknown; message?: unknown };
    if (typeof field !== "string" || typeof message !== "string") {
      continue;
    }
    const key = field.split(".").pop() ?? "";
    if (LIMIT_KEYS.has(key)) {
      result[key as SettingsLimitKey] = message;
    }
  }
  return result;
}
