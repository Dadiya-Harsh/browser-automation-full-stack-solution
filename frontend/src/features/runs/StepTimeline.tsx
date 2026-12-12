import type { RunStepRead } from "../../api/types";
import { StatusBadge } from "../../components/StatusBadge";
import { cn } from "../../lib/cn";
import { formatDuration } from "../../lib/formatters";

export type StepTimelineProps = {
  steps: RunStepRead[];
  selectedId: string | null;
  onSelect: (id: string) => void;
};

export function StepTimeline({ steps, selectedId, onSelect }: StepTimelineProps) {
  return (
    <ol aria-label="Run steps" className="space-y-1">
      {steps.map((step) => (
        <li key={step.id}>
          <button
            type="button"
            onClick={() => onSelect(step.id)}
            aria-current={step.id === selectedId ? "step" : undefined}
            className={cn(
              "flex w-full flex-col gap-1 rounded-md px-3 py-2 text-left transition-colors",
              "hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
              step.id === selectedId && "bg-subtle",
            )}
          >
            <span className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium text-fg">
                <span className="mr-2 font-mono text-xs text-fg-subtle">
                  {String(step.order).padStart(2, "0")}
                </span>
                {step.action}
              </span>
              <span className="font-mono text-xs text-fg-muted">
                {formatDuration(step.duration_ms)}
              </span>
            </span>
            <span className="text-xs text-fg-muted">{step.intent ?? "—"}</span>
            <StatusBadge status={step.status} className="self-start" />
          </button>
        </li>
      ))}
    </ol>
  );
}
