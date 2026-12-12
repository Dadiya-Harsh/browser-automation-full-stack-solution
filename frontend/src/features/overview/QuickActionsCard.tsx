import { Play, Upload } from "lucide-react";
import { Link } from "react-router-dom";

import type { WorkflowRead } from "../../api/types";
import { Card } from "../../components/Card";

export type QuickActionsCardProps = {
  nextScheduledWorkflow: WorkflowRead | null;
};

export function QuickActionsCard({ nextScheduledWorkflow }: QuickActionsCardProps) {
  return (
    <Card className="flex flex-col">
      <div className="border-b border-border px-5 py-3.5">
        <h2 className="text-base font-semibold text-fg">Quick actions</h2>
      </div>
      <div className="flex flex-1 flex-col justify-between gap-3 p-4">
        <div className="space-y-2.5">
          <Link
            to="/workflows"
            className="flex items-center gap-3 rounded-md border border-border bg-panel p-3 transition-colors hover:border-border-strong hover:bg-subtle"
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-accent-soft text-accent-text">
              <Play className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-medium text-fg">Run a workflow</p>
              <p className="text-xs text-fg-muted">Pick a saved workflow and start it now</p>
            </div>
          </Link>

          <Link
            to="/data?tab=documents&action=upload"
            className="flex items-center gap-3 rounded-md border border-border bg-panel p-3 transition-colors hover:border-border-strong hover:bg-subtle"
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-subtle text-fg-muted">
              <Upload className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-medium text-fg">Upload document</p>
              <p className="text-xs text-fg-muted">PDF, XLSX, CSV or DOCX → profile</p>
            </div>
          </Link>
        </div>

        <div className="rounded-md bg-subtle px-3 py-2 text-xs text-fg-muted">
          {nextScheduledWorkflow ? (
            <>
              Next scheduled:{" "}
              <span className="font-medium text-fg">{nextScheduledWorkflow.name}</span>{" "}
              <span className="font-mono text-fg-subtle">
                ({nextScheduledWorkflow.schedule_cron})
              </span>
            </>
          ) : (
            "No scheduled workflows active"
          )}
        </div>
      </div>
    </Card>
  );
}
