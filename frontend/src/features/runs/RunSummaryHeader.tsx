import { Download, Square } from "lucide-react";

import { runTraceUrl } from "../../api/hooks/useRunSteps";
import type { RunDetail } from "../../api/types";
import { Button } from "../../components/Button";
import { StatusBadge } from "../../components/StatusBadge";
import { formatDuration, formatShortId, formatTimestamp } from "../../lib/formatters";

export type RunSummaryHeaderProps = {
  run: RunDetail;
  canCancel: boolean;
  cancelPending: boolean;
  onCancel: () => void;
};

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <span className="text-sm text-fg-muted">
      {label} <span className="font-medium text-fg">{value}</span>
    </span>
  );
}

export function RunSummaryHeader({ run, canCancel, cancelPending, onCancel }: RunSummaryHeaderProps) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-xl font-semibold text-fg">{run.workflow_name}</h2>
          <StatusBadge status={run.status} />
          <span className="rounded border border-border px-1.5 py-0.5 font-mono text-xs text-fg-muted">
            {formatShortId(run.id)}
          </span>
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-1">
          <Meta label="Started" value={formatTimestamp(run.started_at ?? run.queued_at)} />
          <Meta label="Duration" value={formatDuration(run.duration_ms)} />
          <Meta label="Trigger" value={run.trigger} />
          <Meta label="Steps" value={`${run.steps_done} / ${run.steps_total}`} />
          <Meta label="Healed" value={String(run.healed_count)} />
          <Meta label="AI calls" value={String(run.ai_calls)} />
        </div>
        {run.error ? <p className="text-sm text-failed">{run.error}</p> : null}
      </div>
      <div className="flex items-center gap-2">
        {run.has_trace ? (
          <a
            href={runTraceUrl(run.id)}
            download
            className="inline-flex h-8 items-center gap-1.5 rounded border border-border bg-panel px-3 text-sm text-fg hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Download trace
          </a>
        ) : null}
        {canCancel ? (
          <Button
            variant="secondary"
            className="text-failed"
            leftIcon={<Square className="h-3.5 w-3.5" aria-hidden="true" />}
            loading={cancelPending}
            onClick={onCancel}
          >
            Cancel run
          </Button>
        ) : null}
      </div>
    </header>
  );
}
