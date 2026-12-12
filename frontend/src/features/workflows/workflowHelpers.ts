import { z } from "zod";

import type { StepAction, WorkflowStepInput, WorkflowStepRead } from "../../api/types";

export const DEFAULT_STEP_TIMEOUT_MS = 8000;
export const MIN_STEP_TIMEOUT_MS = 1;
export const MAX_STEP_TIMEOUT_MS = 300_000;
export const MAX_FALLBACKS = 10;
export const MAX_PAGES_LIMIT = 1000;

export const STEP_ACTIONS: { value: StepAction; label: string }[] = [
  { value: "goto", label: "goto" },
  { value: "click", label: "click" },
  { value: "fill", label: "fill" },
  { value: "select", label: "select" },
  { value: "check", label: "check" },
  { value: "upload", label: "upload" },
  { value: "download", label: "download" },
  { value: "wait_for", label: "wait for" },
  { value: "switch_frame", label: "switch frame" },
  { value: "dismiss_modal", label: "dismiss modal" },
  { value: "extract_table", label: "extract table" },
  { value: "paginate", label: "paginate" },
  { value: "assert_text", label: "assert text" },
];

export const STEP_ACTION_LABEL: Record<StepAction, string> = {
  goto: "goto",
  click: "click",
  fill: "fill",
  select: "select",
  check: "check",
  upload: "upload",
  download: "download",
  wait_for: "wait for",
  switch_frame: "switch frame",
  dismiss_modal: "dismiss modal",
  extract_table: "extract table",
  paginate: "paginate",
  assert_text: "assert text",
};

export type EditorStep = {
  clientKey: string;
  id?: string;
  order: number;
  action: StepAction;
  selector: string | null;
  fallback_selectors: string[];
  value_template: string | null;
  intent: string;
  frame_selector: string | null;
  timeout_ms: number;
  requires_approval: boolean;
  options: Record<string, unknown>;
  last_healed_at: string | null;
  consecutive_failures: number;
};

const CRON_FIELD_REGEX = /^\S+(\s+\S+){4}$/;

export function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function isValidCronExpression(value: string): boolean {
  return CRON_FIELD_REGEX.test(value.trim());
}

export function isValidSaveAsFilename(value: string): boolean {
  return !value.includes("/") && !value.includes("\\") && !value.includes("..");
}

export const workflowSettingsSchema = z
  .object({
    name: z.string().trim().min(1, "Enter a workflow name"),
    description: z.string(),
    start_url: z
      .string()
      .trim()
      .min(1, "Enter a start URL")
      .refine(isValidHttpUrl, "Enter a valid http:// or https:// URL"),
    credential_id: z.string(),
    profile_id: z.string(),
    schedule_mode: z.enum(["manual", "cron"]),
    schedule_cron: z.string(),
    headed: z.boolean(),
  })
  .superRefine((data, ctx) => {
    if (data.schedule_mode === "cron" && !isValidCronExpression(data.schedule_cron)) {
      ctx.addIssue({
        code: "custom",
        path: ["schedule_cron"],
        message: "Enter a 5-field cron expression (e.g. 0 2 * * *)",
      });
    }
  });

export type WorkflowSettingsFormValues = z.infer<typeof workflowSettingsSchema>;

const STEP_ACTION_VALUES: [StepAction, ...StepAction[]] = [
  "goto",
  "click",
  "fill",
  "select",
  "check",
  "upload",
  "download",
  "wait_for",
  "switch_frame",
  "dismiss_modal",
  "extract_table",
  "paginate",
  "assert_text",
];

export const stepFormSchema = z
  .object({
    action: z.enum(STEP_ACTION_VALUES),
    intent: z.string().trim().min(1, "Enter a plain-language intent for this step"),
    selector: z.string(),
    fallbacks: z
      .array(z.object({ value: z.string() }))
      .max(MAX_FALLBACKS, `At most ${MAX_FALLBACKS} fallback selectors`),
    value_template: z.string(),
    frame_selector: z.string(),
    timeout_ms: z
      .string()
      .trim()
      .refine((raw) => {
        const num = Number(raw);
        return (
          Number.isInteger(num) && num >= MIN_STEP_TIMEOUT_MS && num <= MAX_STEP_TIMEOUT_MS
        );
      }, `Enter a whole number between ${MIN_STEP_TIMEOUT_MS} and ${MAX_STEP_TIMEOUT_MS} ms`),
    requires_approval: z.boolean(),
    opt_url: z.string(),
    opt_expected: z.string(),
    opt_select_match: z.enum(["label", "value"]),
    opt_file_template: z.string(),
    opt_save_as: z.string(),
    opt_wait_state: z.enum(["visible", "hidden", "attached", "detached"]),
    opt_output_key: z.string(),
    opt_columns: z.string(),
    opt_next_selector: z.string(),
    opt_max_pages: z.string(),
    opt_repeat_steps: z.string(),
  })
  .superRefine((data, ctx) => {
    if (data.action !== "goto" && !data.selector.trim()) {
      ctx.addIssue({
        code: "custom",
        path: ["selector"],
        message: "Selector is required for this action",
      });
    }
    if ((data.action === "fill" || data.action === "select") && !data.value_template.trim()) {
      ctx.addIssue({
        code: "custom",
        path: ["value_template"],
        message: `Value template is required for ${STEP_ACTION_LABEL[data.action]}`,
      });
    }
    if (data.action === "goto" && !data.opt_url.trim()) {
      ctx.addIssue({
        code: "custom",
        path: ["opt_url"],
        message: "Destination URL is required for goto",
      });
    }
    if (data.action === "upload" && !data.opt_file_template.trim()) {
      ctx.addIssue({
        code: "custom",
        path: ["opt_file_template"],
        message: "File template is required for upload",
      });
    }
    if (data.action === "download" && data.opt_save_as.trim()) {
      if (!isValidSaveAsFilename(data.opt_save_as.trim())) {
        ctx.addIssue({
          code: "custom",
          path: ["opt_save_as"],
          message: "Filename cannot contain /, \\, or ..",
        });
      }
    }
    if (data.action === "extract_table" && !data.opt_output_key.trim()) {
      ctx.addIssue({
        code: "custom",
        path: ["opt_output_key"],
        message: "Output key is required for extract table",
      });
    }
    if (data.action === "paginate") {
      if (!data.opt_next_selector.trim()) {
        ctx.addIssue({
          code: "custom",
          path: ["opt_next_selector"],
          message: "Next page selector is required for paginate",
        });
      }
      if (data.opt_max_pages.trim()) {
        const maxPages = Number(data.opt_max_pages.trim());
        if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > MAX_PAGES_LIMIT) {
          ctx.addIssue({
            code: "custom",
            path: ["opt_max_pages"],
            message: `Enter a whole number from 1 to ${MAX_PAGES_LIMIT}`,
          });
        }
      }
      if (data.opt_repeat_steps.trim()) {
        const parts = data.opt_repeat_steps
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean);
        const valid = parts.every((item) => {
          const num = Number(item);
          return Number.isInteger(num) && num >= 1;
        });
        if (!valid) {
          ctx.addIssue({
            code: "custom",
            path: ["opt_repeat_steps"],
            message: "Enter comma-separated step numbers (>= 1)",
          });
        }
      }
    }
    if (data.action === "assert_text" && !data.opt_expected.trim()) {
      ctx.addIssue({
        code: "custom",
        path: ["opt_expected"],
        message: "Expected text is required for assert text",
      });
    }
  });

export type StepFormValues = z.infer<typeof stepFormSchema>;

export function buildStepOptionsFromForm(values: StepFormValues): Record<string, unknown> {
  switch (values.action) {
    case "goto":
      return { url: values.opt_url.trim() };
    case "select":
      return { match: values.opt_select_match };
    case "upload":
      return { file_template: values.opt_file_template.trim() };
    case "download":
      return values.opt_save_as.trim() ? { save_as: values.opt_save_as.trim() } : {};
    case "wait_for":
      return { state: values.opt_wait_state };
    case "extract_table": {
      const result: Record<string, unknown> = { output_key: values.opt_output_key.trim() };
      const cols = values.opt_columns
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);
      if (cols.length > 0) {
        result.columns = cols;
      }
      return result;
    }
    case "paginate": {
      const result: Record<string, unknown> = {
        next_selector: values.opt_next_selector.trim(),
      };
      if (values.opt_max_pages.trim()) {
        result.max_pages = Math.round(Number(values.opt_max_pages.trim()));
      }
      const repeated = values.opt_repeat_steps
        .split(",")
        .map((item) => Number(item.trim()))
        .filter((num) => Number.isInteger(num) && num >= 1);
      if (repeated.length > 0) {
        result.repeat_steps = repeated;
      }
      return result;
    }
    case "assert_text":
      return { expected: values.opt_expected.trim() };
    default:
      return {};
  }
}

export function extractHostname(url: string): string {
  try {
    return new URL(url).hostname || url;
  } catch {
    return url;
  }
}

export function formatCronSummary(cron: string | null | undefined): string {
  if (!cron) {
    return "Manual";
  }
  const trimmed = cron.trim();
  const parts = trimmed.split(/\s+/);
  if (parts.length !== 5) {
    return trimmed;
  }
  const [minute = "*", hour = "*", dayOfMonth = "*", month = "*", dayOfWeek = "*"] = parts;

  if (
    minute.startsWith("*/") &&
    hour === "*" &&
    dayOfMonth === "*" &&
    month === "*" &&
    dayOfWeek === "*"
  ) {
    const interval = Number(minute.slice(2));
    if (Number.isInteger(interval) && interval > 0) {
      return `Every ${interval} min`;
    }
  }
  if (minute === "0" && hour === "*" && dayOfMonth === "*" && month === "*" && dayOfWeek === "*") {
    return "Hourly";
  }
  const paddedHour = /^\d+$/.test(hour) ? hour.padStart(2, "0") : null;
  const paddedMinute = /^\d+$/.test(minute) ? minute.padStart(2, "0") : null;
  if (paddedHour && paddedMinute && dayOfMonth === "*" && month === "*") {
    if (dayOfWeek === "*") {
      return `Daily ${paddedHour}:${paddedMinute}`;
    }
    const dayMap: Record<string, string> = {
      "0": "Sun",
      "1": "Mon",
      "2": "Tue",
      "3": "Wed",
      "4": "Thu",
      "5": "Fri",
      "6": "Sat",
      "7": "Sun",
    };
    const dayLabel = dayMap[dayOfWeek];
    if (dayLabel) {
      return `${dayLabel} ${paddedHour}:${paddedMinute}`;
    }
  }
  return trimmed;
}

export function formatStepOrder(order: number): string {
  return String(order).padStart(2, "0");
}

function makeClientKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `tmp-${crypto.randomUUID()}`;
  }
  return `tmp-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function toEditorStep(step: WorkflowStepRead): EditorStep {
  return {
    clientKey: step.id,
    id: step.id,
    order: step.order,
    action: step.action,
    selector: step.selector,
    fallback_selectors: [...step.fallback_selectors],
    value_template: step.value_template,
    intent: step.intent,
    frame_selector: step.frame_selector,
    timeout_ms: step.timeout_ms,
    requires_approval: step.requires_approval,
    options: { ...step.options },
    last_healed_at: step.last_healed_at,
    consecutive_failures: step.consecutive_failures,
  };
}

function defaultOptionsForAction(action: StepAction): Record<string, unknown> {
  switch (action) {
    case "goto":
      return { url: "{{workflow.start_url}}" };
    case "select":
      return { match: "label" };
    case "wait_for":
      return { state: "visible" };
    case "paginate":
      return { max_pages: 5 };
    default:
      return {};
  }
}

export function createBlankStep(action: StepAction, order: number): EditorStep {
  return {
    clientKey: makeClientKey(),
    order,
    action,
    selector: action === "goto" ? null : "",
    fallback_selectors: [],
    value_template: null,
    intent: "",
    frame_selector: null,
    timeout_ms: DEFAULT_STEP_TIMEOUT_MS,
    requires_approval: false,
    options: defaultOptionsForAction(action),
    last_healed_at: null,
    consecutive_failures: 0,
  };
}

export function renumberSteps(steps: EditorStep[]): EditorStep[] {
  return steps.map((step, index) => ({
    ...step,
    order: index + 1,
  }));
}

export function toStepInput(step: EditorStep, order: number): WorkflowStepInput {
  const trimmedSelector = step.selector?.trim() ?? "";
  const trimmedValue = step.value_template?.trim() ?? "";
  const trimmedFrame = step.frame_selector?.trim() ?? "";
  const cleanFallbacks = step.fallback_selectors
    .map((item) => item.trim())
    .filter((item) => item.length > 0);

  const payload: WorkflowStepInput = {
    order,
    action: step.action,
    selector: trimmedSelector.length > 0 ? trimmedSelector : null,
    fallback_selectors: cleanFallbacks,
    value_template: trimmedValue.length > 0 ? trimmedValue : null,
    intent: step.intent.trim(),
    frame_selector: trimmedFrame.length > 0 ? trimmedFrame : null,
    timeout_ms: step.timeout_ms,
    requires_approval: step.requires_approval,
    options: step.options,
  };

  if (step.id) {
    payload.id = step.id;
  }

  return payload;
}

export function readStringOption(options: Record<string, unknown>, key: string): string {
  const val = options[key];
  return typeof val === "string" ? val : "";
}

export function readNumberOption(options: Record<string, unknown>, key: string): string {
  const val = options[key];
  return typeof val === "number" && Number.isFinite(val) ? String(val) : "";
}

export function readStringArrayOption(options: Record<string, unknown>, key: string): string {
  const val = options[key];
  if (!Array.isArray(val)) {
    return "";
  }
  return val.map((item) => String(item)).join(", ");
}

function validateStepOptions(step: EditorStep, label: string): string | null {
  switch (step.action) {
    case "goto":
      return readStringOption(step.options, "url").trim()
        ? null
        : `${label} (goto) requires a destination URL.`;
    case "upload":
      return readStringOption(step.options, "file_template").trim()
        ? null
        : `${label} (upload) requires a file template.`;
    case "download": {
      const saveAs = readStringOption(step.options, "save_as").trim();
      if (saveAs && !isValidSaveAsFilename(saveAs)) {
        return `${label} (download) save-as filename cannot contain /, \\, or ..`;
      }
      return null;
    }
    case "extract_table":
      return readStringOption(step.options, "output_key").trim()
        ? null
        : `${label} (extract table) requires an output key.`;
    case "paginate":
      return readStringOption(step.options, "next_selector").trim()
        ? null
        : `${label} (paginate) requires a next page selector.`;
    case "assert_text":
      return readStringOption(step.options, "expected").trim()
        ? null
        : `${label} (assert text) requires expected text.`;
    default:
      return null;
  }
}

export function validateEditorSteps(
  steps: EditorStep[],
): { stepClientKey: string; message: string } | null {
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index];
    if (!step) {
      continue;
    }
    const label = `Step ${formatStepOrder(index + 1)}`;
    if (!step.intent.trim()) {
      return { stepClientKey: step.clientKey, message: `${label} needs an intent.` };
    }
    if (step.action !== "goto" && !(step.selector ?? "").trim()) {
      return {
        stepClientKey: step.clientKey,
        message: `${label} (${STEP_ACTION_LABEL[step.action]}) requires a selector.`,
      };
    }
    if (
      (step.action === "fill" || step.action === "select") &&
      !(step.value_template ?? "").trim()
    ) {
      return {
        stepClientKey: step.clientKey,
        message: `${label} (${STEP_ACTION_LABEL[step.action]}) requires a value template.`,
      };
    }
    const optionError = validateStepOptions(step, label);
    if (optionError) {
      return { stepClientKey: step.clientKey, message: optionError };
    }
  }
  return null;
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) {
    return "";
  }
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return "";
  }
  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
  }).format(parsed);
}
