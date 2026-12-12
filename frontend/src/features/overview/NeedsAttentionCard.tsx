import { AlertTriangle, CheckCircle2, Hand, Pause } from "lucide-react";
import { Link } from "react-router-dom";

import type { AttentionItem } from "../../api/hooks/useOverview";
import { Card } from "../../components/Card";
import { LinkButton } from "../../components/LinkButton";
import { formatShortId, formatTimeAgo } from "../../lib/formatters";

export type NeedsAttentionCardProps = {
  items: AttentionItem[];
};

export function NeedsAttentionCard({ items }: NeedsAttentionCardProps) {
  return (
    <Card className="flex flex-col lg:col-span-2">
      <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
        <div className="flex items-center gap-2">
          <h2 className="text-base font-semibold text-fg">Needs attention</h2>
          {items.length > 0 ? (
            <span className="text-xs text-fg-subtle">{items.length} waiting</span>
          ) : null}
        </div>
        <Link
          to="/runs?status=paused"
          className="text-xs font-medium text-accent-text hover:underline"
        >
          View in Runs
        </Link>
      </div>

      {items.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center px-6 py-10 text-center">
          <CheckCircle2 className="mb-2 h-5 w-5 text-success" aria-hidden="true" />
          <p className="text-sm font-medium text-fg">All clear</p>
          <p className="mt-0.5 text-xs text-fg-muted">
            No paused runs or tripped workflows right now.
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-border">
          {items.map((item) => {
            if (item.kind === "paused_run") {
              return (
                <li
                  key={`run-${item.runId}`}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
                >
                  <div className="flex min-w-0 items-start gap-3">
                    <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-paused-border bg-paused-soft text-paused">
                      <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-fg">
                        {item.workflowName}{" "}
                        <span className="font-mono text-xs font-normal text-fg-subtle">
                          {formatShortId(item.runId)}
                        </span>
                      </p>
                      <p className="mt-0.5 text-xs text-fg-muted">
                        {item.currentStep !== null ? `Paused at step ${item.currentStep} · ` : ""}
                        {item.reason}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-fg-subtle">
                      {formatTimeAgo(item.timestamp)}
                    </span>
                    <LinkButton
                      to={`/runs/${item.runId}`}
                      variant="primary"
                      size="sm"
                      leftIcon={<Hand className="h-3.5 w-3.5" aria-hidden="true" />}
                    >
                      Take over
                    </LinkButton>
                  </div>
                </li>
              );
            }

            return (
              <li
                key={`wf-${item.workflowId}`}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
              >
                <div className="flex min-w-0 items-start gap-3">
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-paused-border bg-paused-soft text-paused">
                    <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-fg">{item.workflowName}</p>
                    <p className="mt-0.5 text-xs text-fg-muted">{item.reason}</p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <span className="text-xs text-fg-subtle">{formatTimeAgo(item.timestamp)}</span>
                  <LinkButton
                    to={`/workflows/${item.workflowId}`}
                    variant="secondary"
                    size="sm"
                  >
                    Review workflow
                  </LinkButton>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
