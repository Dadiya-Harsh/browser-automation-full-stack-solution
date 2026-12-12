import { AlertTriangle, CheckCircle2, Play, RotateCcw, Save } from "lucide-react";
import { Link } from "react-router-dom";

import { Button } from "../../components/Button";

export type WorkflowEditorHeaderProps = {
  isNew: boolean;
  workflowName: string;
  isDirty: boolean;
  isSaving: boolean;
  isRunning: boolean;
  isResettingBreaker: boolean;
  isActive: boolean;
  breakerTripped: boolean;
  onRunNow: () => void;
  onResetBreaker: () => void;
};

export function WorkflowEditorHeader({
  isNew,
  workflowName,
  isDirty,
  isSaving,
  isRunning,
  isResettingBreaker,
  isActive,
  breakerTripped,
  onRunNow,
  onResetBreaker,
}: WorkflowEditorHeaderProps) {
  const canRun = !isNew && isActive && !breakerTripped;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-sm">
            <Link
              to="/workflows"
              className="text-fg-muted hover:text-fg focus-visible:outline-none focus-visible:underline"
            >
              Workflows
            </Link>
            <span className="text-fg-subtle">/</span>
            <span className="font-semibold text-fg">
              {workflowName.trim() || (isNew ? "New workflow" : "Untitled workflow")}
            </span>
          </nav>

          {isNew ? (
            <span className="inline-flex items-center rounded-full border border-border bg-subtle px-2 py-0.5 text-xs font-medium text-fg-muted">
              Draft
            </span>
          ) : isDirty ? (
            <span className="inline-flex items-center rounded-full border border-paused-border bg-paused-soft px-2 py-0.5 text-xs font-medium text-paused">
              Unsaved changes
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full border border-success-border bg-success-soft px-2 py-0.5 text-xs font-medium text-success">
              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
              Saved
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="submit"
            variant={isNew ? "primary" : "secondary"}
            size="md"
            loading={isSaving}
            leftIcon={<Save className="h-3.5 w-3.5" aria-hidden="true" />}
          >
            Save
          </Button>
          {!isNew ? (
            <Button
              type="button"
              variant="primary"
              size="md"
              disabled={!canRun || isSaving}
              loading={isRunning}
              title={
                breakerTripped
                  ? "Reset the circuit breaker before running"
                  : !isActive
                    ? "Enable this workflow before running"
                    : undefined
              }
              leftIcon={<Play className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={onRunNow}
            >
              Run now
            </Button>
          ) : null}
        </div>
      </div>

      {breakerTripped ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-paused-border bg-paused-soft px-4 py-3 text-sm"
        >
          <div className="flex items-start gap-2.5 text-paused">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-semibold">Disabled by circuit breaker</p>
              <p className="text-xs text-fg-muted">
                This workflow failed consecutive runs and scheduling was paused. Fix the broken step,
                save, and reset the breaker to re-enable.
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="warning"
            size="sm"
            loading={isResettingBreaker}
            leftIcon={<RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />}
            onClick={onResetBreaker}
          >
            Reset breaker
          </Button>
        </div>
      ) : null}
    </div>
  );
}
