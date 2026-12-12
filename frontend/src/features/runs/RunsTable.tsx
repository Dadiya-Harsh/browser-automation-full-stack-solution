import { Link } from "react-router-dom";

import type { RunRead } from "../../api/types";
import { Card } from "../../components/Card";
import { PaginationBar } from "../../components/PaginationBar";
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

export type RunsTableProps = {
  runs: RunRead[];
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
};

export function RunsTable({ runs, page, pageSize, total, onPageChange }: RunsTableProps) {
  return (
    <Card className="overflow-hidden">
      <Table aria-label="Runs">
        <TableHead>
          <tr>
            <TableHeaderCell>Run ID</TableHeaderCell>
            <TableHeaderCell>Workflow</TableHeaderCell>
            <TableHeaderCell>Status</TableHeaderCell>
            <TableHeaderCell>Trigger</TableHeaderCell>
            <TableHeaderCell>Started</TableHeaderCell>
            <TableHeaderCell>Duration</TableHeaderCell>
            <TableHeaderCell>Steps</TableHeaderCell>
            <TableHeaderCell className="text-right">Healed</TableHeaderCell>
          </tr>
        </TableHead>
        <TableBody>
          {runs.map((run) => (
            <TableRow key={run.id}>
              <TableCell className="font-mono text-sm">
                <Link
                  to={`/runs/${run.id}`}
                  aria-label={`Open run ${formatShortId(run.id)}`}
                  className="text-accent-text hover:underline focus-visible:outline-none focus-visible:underline"
                >
                  {formatShortId(run.id)}
                </Link>
              </TableCell>
              <TableCell className="font-medium">{run.workflow_name}</TableCell>
              <TableCell>
                <StatusBadge status={run.status} />
              </TableCell>
              <TableCell className="text-sm capitalize text-fg-muted">{run.trigger}</TableCell>
              <TableCell className="text-sm text-fg-muted">
                {formatTimestamp(run.started_at ?? run.queued_at)}
              </TableCell>
              <TableCell className="font-mono text-xs text-fg-muted">
                {formatDuration(run.duration_ms)}
              </TableCell>
              <TableCell className="font-mono text-sm text-fg-muted">
                {run.steps_done} / {run.steps_total}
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
      <PaginationBar page={page} pageSize={pageSize} total={total} onPageChange={onPageChange} />
    </Card>
  );
}
