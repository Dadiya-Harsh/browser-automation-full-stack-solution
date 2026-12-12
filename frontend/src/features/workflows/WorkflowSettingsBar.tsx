import type { Control, FieldErrors, UseFormRegister } from "react-hook-form";
import { Controller } from "react-hook-form";

import type { CredentialRead, ProfileRead } from "../../api/types";
import { Card } from "../../components/Card";
import { Input } from "../../components/Input";
import { Select } from "../../components/Select";
import { Toggle } from "../../components/Toggle";
import { cn } from "../../lib/cn";
import {
  formatCronSummary,
  isValidCronExpression,
  type WorkflowSettingsFormValues,
} from "./workflowHelpers";

export type WorkflowSettingsBarProps = {
  scheduleMode: "manual" | "cron";
  scheduleCron: string;
  credentials: CredentialRead[];
  profiles: ProfileRead[];
  register: UseFormRegister<WorkflowSettingsFormValues>;
  control: Control<WorkflowSettingsFormValues>;
  errors: FieldErrors<WorkflowSettingsFormValues>;
  onScheduleModeChange: (mode: "manual" | "cron") => void;
};

export function WorkflowSettingsBar({
  scheduleMode,
  scheduleCron,
  credentials,
  profiles,
  register,
  control,
  errors,
  onScheduleModeChange,
}: WorkflowSettingsBarProps) {
  const cronHint =
    scheduleMode === "cron" && isValidCronExpression(scheduleCron)
      ? formatCronSummary(scheduleCron)
      : undefined;

  return (
    <Card className="p-4">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-5">
        <Input
          label="Name"
          placeholder="Add candidate - mock portal"
          error={errors.name?.message}
          {...register("name")}
        />

        <Input
          label="Start URL"
          placeholder="https://example.com/login"
          error={errors.start_url?.message}
          {...register("start_url")}
        />

        <Controller
          control={control}
          name="credential_id"
          render={({ field }) => (
            <Select
              label="Linked credential"
              value={field.value}
              onChange={field.onChange}
              onBlur={field.onBlur}
              error={errors.credential_id?.message}
            >
              <option value="">None</option>
              {credentials.map((credential) => (
                <option key={credential.id} value={credential.id}>
                  {credential.name}
                </option>
              ))}
            </Select>
          )}
        />

        <Controller
          control={control}
          name="profile_id"
          render={({ field }) => (
            <Select
              label="Linked profile"
              value={field.value}
              onChange={field.onChange}
              onBlur={field.onBlur}
              error={errors.profile_id?.message}
            >
              <option value="">None</option>
              {profiles.map((profile) => (
                <option key={profile.id} value={profile.id}>
                  {profile.name}
                </option>
              ))}
            </Select>
          )}
        />

        <div className="space-y-1.5">
          <span className="block text-sm font-medium text-fg">Schedule</span>
          <div className="flex items-start gap-2">
            <div
              role="group"
              aria-label="Schedule mode"
              className="inline-flex h-9 shrink-0 rounded border border-border bg-subtle p-0.5"
            >
              <button
                type="button"
                onClick={() => onScheduleModeChange("manual")}
                aria-pressed={scheduleMode === "manual"}
                className={cn(
                  "rounded-sm px-2.5 text-xs font-medium transition-colors",
                  scheduleMode === "manual"
                    ? "bg-panel text-fg shadow-sm"
                    : "text-fg-muted hover:text-fg",
                )}
              >
                Manual
              </button>
              <button
                type="button"
                onClick={() => onScheduleModeChange("cron")}
                aria-pressed={scheduleMode === "cron"}
                className={cn(
                  "rounded-sm px-2.5 text-xs font-medium transition-colors",
                  scheduleMode === "cron"
                    ? "bg-panel text-fg shadow-sm"
                    : "text-fg-muted hover:text-fg",
                )}
              >
                Cron
              </button>
            </div>

            {scheduleMode === "cron" ? (
              <div className="min-w-0 flex-1">
                <Input
                  aria-label="Cron expression"
                  placeholder="0 2 * * *"
                  mono
                  error={errors.schedule_cron?.message}
                  hint={cronHint}
                  {...register("schedule_cron")}
                />
              </div>
            ) : null}
          </div>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-4 border-t border-border pt-3">
        <div className="min-w-[240px] flex-1">
          <Input
            label="Description"
            placeholder="Optional description of what this workflow automates"
            error={errors.description?.message}
            {...register("description")}
          />
        </div>

        <div className="flex items-center gap-3 pt-4">
          <Controller
            control={control}
            name="headed"
            render={({ field }) => (
              <Toggle
                checked={field.value}
                onChange={field.onChange}
                label="Headed browser (live view)"
              />
            )}
          />
        </div>
      </div>
    </Card>
  );
}
