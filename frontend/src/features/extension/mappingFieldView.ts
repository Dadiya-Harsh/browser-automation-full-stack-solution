import type { MappingFieldDetail } from "../../api/types";

export type FieldOutcome = "filled" | "edited" | "empty" | "failed";

export const OUTCOME_LABELS: Record<FieldOutcome, string> = {
  filled: "Filled",
  edited: "User edited",
  empty: "Left empty",
  failed: "Failed",
};

export function fieldOutcome(field: MappingFieldDetail): FieldOutcome {
  if (field.result === "failed") {
    return "failed";
  }
  if (field.result === "skipped" || field.result === null) {
    return "empty";
  }
  return field.edited ? "edited" : "filled";
}

function stringify(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  return typeof value === "string" ? value : JSON.stringify(value);
}

export function fieldValueText(field: MappingFieldDetail): string {
  const outcome = fieldOutcome(field);
  if (outcome === "empty") {
    return field.note ?? "No matching profile key";
  }
  const proposed = field.display_value ?? stringify(field.proposed_value);
  if (outcome === "edited") {
    return `${proposed} → ${stringify(field.final_value)}`;
  }
  return proposed;
}
