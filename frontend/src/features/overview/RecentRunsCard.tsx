import { Play } from "lucide-react";
import { Link } from "react-router-dom";

import type { RunRead } from "../../api/types";
import { Card } from "../../components/Card";
import { EmptyState } from "../../components/EmptyState";
import { StatusBadge } from "../../components/StatusBadge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "../../components/Table";
import { formatDuration, formatShortId, formatTimestamp } from "../../lib/formatters";

export type RecentRunsCardProps = {
  runs: RunRead[];
};

export function RecentRunsCard({ runs }: RecentRunsCardProps) {
  return (
    <Card className="overflow-hidden">
      <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
        <h2 className="text-base font-semibold text-fg">Recent runs</h2>
        {runs.length > 0 ? (
          <Link to="/runs" className="text-xs font-medium text-accent-text hover:underline">
            View all runs
          </Link>
        ) : null}
      </div>

      {runs.length === 0 ? (
        <EmptyState
          icon={<Play className="h-4 w-4" aria-hidden="true" />}
          title="No runs yet"
          description="Runs show up here once you start a workflow."
          className="rounded-none border-0 py-10"
        />
      ) : (
        <Table>
          <TableHead>
            <tr>
              <TableHeaderCell>Workflow</TableHeaderCell>
              <TableHeaderCell>Status</TableHeaderCell>
              <TableHeaderCell>Started</TableHeaderCell>
              <TableHeaderCell>Duration</TableHeaderCell>
              <TableHeaderCell className="text-right">Healed steps</TableHeaderCell>
            </tr>
          </TableHead>
          <TableBody>
            {runs.map((run) => (
              <TableRow key={run.id}>
                <TableCell>
                  <Link
                    to={`/runs/${run.id}`}
                    className="group block focus-visible:outline-none focus-visible:underline"
                  >
                    <div className="font-medium text-fg group-hover:text-accent-text">
                      {run.workflow_name}
                    </div>
                    <div className="font-mono text-xs text-fg-subtle">
                      {formatShortId(run.id)}
                    </div>
                  </Link>
                </TableCell>
                <TableCell>
                  <StatusBadge status={run.status} />
                </TableCell>
                <TableCell className="text-sm text-fg-muted">
                  {formatTimestamp(run.started_at ?? run.queued_at)}
                </TableCell>
                <TableCell className="font-mono text-xs text-fg-muted">
                  {formatDuration(run.duration_ms)}
                </TableCell>
                <TableCell className="text-right font-mono text-sm">
                  {run.healed_count > 0 ? (
                    <span className="font-medium text-healed">{run.healed_count}</span>
                  ) : (
                    <span className="text-fg-subtle">—</span>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Card>
  );
}
