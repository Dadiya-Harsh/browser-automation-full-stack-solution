import { ChevronDown, ChevronUp } from "lucide-react";

import { StatusBadge } from "../../components/StatusBadge";
import { Toggle } from "../../components/Toggle";
import { cn } from "../../lib/cn";
import {
  formatShortDate,
  formatStepOrder,
  readStringOption,
  STEP_ACTION_LABEL,
  type EditorStep,
} from "./workflowHelpers";

export type StepCardProps = {
  step: EditorStep;
  index: number;
  totalSteps: number;
  selected: boolean;
  onSelect: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onToggleApproval: (next: boolean) => void;
};

export function StepCard({
  step,
  index,
  totalSteps,
  selected,
  onSelect,
  onMoveUp,
  onMoveDown,
  onToggleApproval,
}: StepCardProps) {
  const orderLabel = formatStepOrder(index + 1);
  const actionLabel = STEP_ACTION_LABEL[step.action];
  const healedDate = formatShortDate(step.last_healed_at);
  // A goto step has a URL, not a selector, unless one is set to wait for.
  const showsUrl = step.action === "goto" && !step.selector;
  const selectorDisplay =
    step.selector || (showsUrl ? readStringOption(step.options, "url") : "") || "—";

  return (
    <div
      className={cn(
        "rounded-lg border bg-panel p-3.5 transition-colors",
        selected
          ? "border-accent ring-1 ring-accent"
          : "border-border hover:border-border-strong",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <button
          type="button"
          onClick={onSelect}
          className="min-w-0 flex-1 text-left focus-visible:outline-none"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs text-fg-subtle">{orderLabel}</span>
            <span className="rounded border border-border bg-subtle px-1.5 py-0.5 text-xs font-medium text-fg">
              {actionLabel}
            </span>
            <span className="truncate text-sm font-medium text-fg">
              {step.intent || <span className="italic text-fg-subtle">Untitled step</span>}
            </span>
            {step.last_healed_at ? (
              <StatusBadge
                status="healed"
                label={healedDate ? `Healed ${healedDate}` : "Healed"}
              />
            ) : null}
          </div>

          <div className="mt-2 space-y-1 pl-6 text-xs">
            <div className="flex items-baseline gap-2">
              <span className="w-14 shrink-0 text-fg-subtle">{showsUrl ? "URL" : "Selector"}</span>
              <code className="truncate font-mono text-fg-muted">{selectorDisplay}</code>
            </div>
            {step.value_template ? (
              <div className="flex items-baseline gap-2">
                <span className="w-14 shrink-0 text-fg-subtle">Value</span>
                <code className="truncate rounded bg-accent-soft px-1.5 py-0.5 font-mono text-accent-text">
                  {step.value_template}
                </code>
              </div>
            ) : null}
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-2">
          <Toggle
            checked={step.requires_approval}
            onChange={onToggleApproval}
            label="Needs approval"
          />

          <div className="flex items-center gap-0.5 border-l border-border pl-2">
            <button
              type="button"
              onClick={onMoveUp}
              disabled={index === 0}
              aria-label={`Move step ${orderLabel} up`}
              className="flex h-7 w-7 items-center justify-center rounded text-fg-muted transition-colors hover:bg-subtle hover:text-fg disabled:cursor-not-allowed disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <ChevronUp className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onMoveDown}
              disabled={index === totalSteps - 1}
              aria-label={`Move step ${orderLabel} down`}
              className="flex h-7 w-7 items-center justify-center rounded text-fg-muted transition-colors hover:bg-subtle hover:text-fg disabled:cursor-not-allowed disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
