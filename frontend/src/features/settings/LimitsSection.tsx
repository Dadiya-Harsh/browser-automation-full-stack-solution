import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm, useWatch } from "react-hook-form";

import { useUpdateSettings } from "../../api/hooks/useSettings";
import { ApiError } from "../../api/client";
import type { SettingsLimits } from "../../api/types";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { Input } from "../../components/Input";
import { useToast } from "../../context/ToastContext";
import { LIMIT_FIELDS } from "./limitFields";
import {
  changedLimits,
  limitErrorsFromDetails,
  limitsSchema,
  limitsToFormValues,
  resetPatch,
  type LimitsFormValues,
} from "./limitsForm";

const HTTP_UNPROCESSABLE = 422;

export type LimitsSectionProps = {
  limits: SettingsLimits;
};

export function LimitsSection({ limits }: LimitsSectionProps) {
  const { addToast } = useToast();
  const update = useUpdateSettings();
  const [showAdvanced, setShowAdvanced] = useState(false);
  const {
    register,
    handleSubmit,
    control,
    setError,
    reset,
    formState: { errors },
  } = useForm<LimitsFormValues>({
    resolver: zodResolver(limitsSchema),
    defaultValues: limitsToFormValues(limits),
  });

  const watched = useWatch({ control });
  const changed = changedLimits(watched, limits);
  const hasChanges = Object.keys(changed).length > 0;

  function showServerError(error: unknown) {
    if (error instanceof ApiError && error.status === HTTP_UNPROCESSABLE) {
      const fieldErrors = limitErrorsFromDetails(error.details);
      for (const [key, message] of Object.entries(fieldErrors)) {
        setError(key as keyof LimitsFormValues, { message });
        if (LIMIT_FIELDS.find((field) => field.key === key)?.advanced) {
          setShowAdvanced(true);
        }
      }
      if (Object.keys(fieldErrors).length > 0) {
        return;
      }
    }
    const message = error instanceof Error ? error.message : "Couldn't save limits.";
    addToast({ variant: "error", title: "Couldn't save limits", description: message });
  }

  async function save(patch: Record<string, number | null>, title: string) {
    try {
      const saved = await update.mutateAsync({ limits: patch });
      reset(limitsToFormValues(saved.limits));
      addToast({ variant: "success", title });
    } catch (error) {
      showServerError(error);
    }
  }

  function renderField(field: (typeof LIMIT_FIELDS)[number]) {
    return (
      <div key={field.key} className="flex flex-wrap items-start justify-between gap-3 py-3">
        <div className="min-w-0 flex-1">
          <label htmlFor={`limit-${field.key}`} className="text-sm font-medium text-fg">
            {field.label}
          </label>
          <p id={`limit-${field.key}-hint`} className="text-sm text-fg-muted">
            {field.hint}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-24">
            <Input
              id={`limit-${field.key}`}
              type="number"
              inputMode="decimal"
              step={field.step}
              aria-describedby={`limit-${field.key}-hint`}
              error={errors[field.key]?.message}
              className="text-right"
              {...register(field.key)}
            />
          </div>
          <span className="w-20 text-sm text-fg-muted">{field.unit}</span>
        </div>
      </div>
    );
  }

  return (
    <Card id="settings-limits" className="scroll-mt-4 p-5">
      <h2 className="text-base font-semibold text-fg">Limits</h2>
      <form
        onSubmit={handleSubmit((values) => save(changedLimits(values, limits), "Limits saved"))}
        noValidate
      >
        <div className="divide-y divide-border">
          {LIMIT_FIELDS.filter((field) => !field.advanced).map(renderField)}
        </div>
        <button
          type="button"
          aria-expanded={showAdvanced}
          onClick={() => setShowAdvanced((prev) => !prev)}
          className="mt-2 rounded text-sm text-accent-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          Advanced
        </button>
        {showAdvanced ? (
          <div className="divide-y divide-border">
            {LIMIT_FIELDS.filter((field) => field.advanced).map(renderField)}
          </div>
        ) : null}
        <div className="mt-4 flex items-center justify-end gap-2 border-t border-border pt-4">
          <Button
            variant="ghost"
            disabled={update.isPending}
            onClick={() => void save(resetPatch(), "Limits reset to defaults")}
          >
            Reset to defaults
          </Button>
          <Button type="submit" variant="primary" disabled={!hasChanges} loading={update.isPending}>
            Save limits
          </Button>
        </div>
      </form>
    </Card>
  );
}
