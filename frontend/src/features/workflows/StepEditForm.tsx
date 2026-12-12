import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, X } from "lucide-react";
import { Controller, useFieldArray, useForm, useWatch } from "react-hook-form";

import { Input } from "../../components/Input";
import { Select } from "../../components/Select";
import { Toggle } from "../../components/Toggle";
import { StepOptionFields } from "./StepOptionFields";
import {
  DEFAULT_STEP_TIMEOUT_MS,
  MAX_FALLBACKS,
  MAX_STEP_TIMEOUT_MS,
  MIN_STEP_TIMEOUT_MS,
  STEP_ACTIONS,
  buildStepOptionsFromForm,
  formatShortDate,
  readNumberOption,
  readStringArrayOption,
  readStringOption,
  stepFormSchema,
  type EditorStep,
  type StepFormValues,
} from "./workflowHelpers";

export type StepEditFormProps = {
  formId: string;
  step: EditorStep;
  onApply: (updated: EditorStep) => void;
};

function toDefaultValues(step: EditorStep): StepFormValues {
  const selectMatch = readStringOption(step.options, "match");
  const waitState = readStringOption(step.options, "state");
  return {
    action: step.action,
    intent: step.intent,
    selector: step.selector ?? "",
    fallbacks: step.fallback_selectors.map((value) => ({ value })),
    value_template: step.value_template ?? "",
    frame_selector: step.frame_selector ?? "",
    timeout_ms: String(step.timeout_ms || DEFAULT_STEP_TIMEOUT_MS),
    requires_approval: step.requires_approval,
    opt_url: readStringOption(step.options, "url"),
    opt_expected: readStringOption(step.options, "expected"),
    opt_select_match: selectMatch === "value" ? "value" : "label",
    opt_file_template: readStringOption(step.options, "file_template"),
    opt_save_as: readStringOption(step.options, "save_as"),
    opt_wait_state:
      waitState === "hidden" || waitState === "attached" || waitState === "detached"
        ? waitState
        : "visible",
    opt_output_key: readStringOption(step.options, "output_key"),
    opt_columns: readStringArrayOption(step.options, "columns"),
    opt_next_selector: readStringOption(step.options, "next_selector"),
    opt_max_pages: readNumberOption(step.options, "max_pages"),
    opt_repeat_steps: readStringArrayOption(step.options, "repeat_steps"),
  };
}

export function StepEditForm({ formId, step, onApply }: StepEditFormProps) {
  const {
    register,
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<StepFormValues>({
    resolver: zodResolver(stepFormSchema),
    defaultValues: toDefaultValues(step),
  });

  const { fields, append, remove } = useFieldArray({
    control,
    name: "fallbacks",
  });

  const action = useWatch({ control, name: "action" });
  const healedDate = formatShortDate(step.last_healed_at);
  const valueRequired = action === "fill" || action === "select";

  function onSubmit(values: StepFormValues) {
    onApply({
      ...step,
      action: values.action,
      intent: values.intent.trim(),
      selector: values.selector.trim() || null,
      fallback_selectors: values.fallbacks.map((item) => item.value.trim()).filter(Boolean),
      value_template: values.value_template.trim() || null,
      frame_selector: values.frame_selector.trim() || null,
      timeout_ms: Math.round(Number(values.timeout_ms.trim())),
      requires_approval: values.requires_approval,
      options: buildStepOptionsFromForm(values),
    });
  }

  return (
    <form id={formId} onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
      <Select label="Action" {...register("action")}>
        {STEP_ACTIONS.map((item) => (
          <option key={item.value} value={item.value}>
            {item.label}
          </option>
        ))}
      </Select>

      <Input
        label="Intent"
        placeholder="Email field on Add Candidate form"
        error={errors.intent?.message}
        hint="Plain words. The AI reads this when the selector breaks."
        {...register("intent")}
      />

      <Input
        label={action === "goto" ? "Selector (optional)" : "Selector"}
        mono
        placeholder={action === "goto" ? "Optional for goto" : "#email"}
        error={errors.selector?.message}
        hint={healedDate ? `Healed on ${healedDate}` : undefined}
        {...register("selector")}
      />

      <div className="space-y-2">
        <span className="block text-sm font-medium text-fg">Fallback selectors</span>
        {fields.map((field, index) => (
          <div key={field.id} className="flex items-center gap-1.5">
            <input
              type="text"
              aria-label={`Fallback selector ${index + 1}`}
              placeholder="input[name=email]"
              className="h-9 w-full rounded border border-border bg-panel px-3 font-mono text-sm text-fg placeholder:text-fg-subtle hover:border-border-strong focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent"
              {...register(`fallbacks.${index}.value`)}
            />
            <button
              type="button"
              aria-label={`Remove fallback selector ${index + 1}`}
              onClick={() => remove(index)}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded border border-border text-fg-subtle hover:bg-subtle hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        ))}

        {fields.length < MAX_FALLBACKS ? (
          <button
            type="button"
            onClick={() => append({ value: "" })}
            className="inline-flex items-center gap-1 text-xs font-medium text-accent-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <Plus className="h-3 w-3" aria-hidden="true" />
            <span>Add fallback</span>
          </button>
        ) : null}
        <p className="text-xs text-fg-subtle">Tried in order before asking the AI.</p>
      </div>

      <Input
        label={valueRequired ? "Value template" : "Value template (optional)"}
        mono
        placeholder="{{profile.email}}"
        error={errors.value_template?.message}
        {...register("value_template")}
      />

      <Input
        label="Frame selector"
        mono
        placeholder="iframe#checkout"
        error={errors.frame_selector?.message}
        {...register("frame_selector")}
      />

      <Input
        label="Timeout (ms)"
        type="number"
        min={MIN_STEP_TIMEOUT_MS}
        max={MAX_STEP_TIMEOUT_MS}
        error={errors.timeout_ms?.message}
        {...register("timeout_ms")}
      />

      <StepOptionFields action={action} register={register} errors={errors} />

      <div className="rounded-md border border-border bg-subtle/60 p-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-sm font-medium text-fg">Needs approval</p>
            <p className="text-xs text-fg-subtle">
              Pause before this step until someone approves it
            </p>
          </div>
          <Controller
            control={control}
            name="requires_approval"
            render={({ field }) => (
              <Toggle
                checked={field.value}
                onChange={field.onChange}
                ariaLabel="Needs approval"
              />
            )}
          />
        </div>
      </div>
    </form>
  );
}
