import type { HealKind, HealRead } from "../../api/types";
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
import { formatTimestamp } from "../../lib/formatters";

// A modal heal teaches the workflow how to close a blocking popup instead of repairing a step.
const HEAL_KIND_LABEL: Record<HealKind, string> = { selector: "Selector", modal: "Popup" };

export type HealsTableProps = {
  heals: HealRead[];
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  onSelect: (id: string) => void;
};

export function HealsTable({ heals, page, pageSize, total, onPageChange, onSelect }: HealsTableProps) {
  return (
    <Card className="overflow-hidden">
      <Table aria-label="Heal history">
        <TableHead>
          <tr>
            <TableHeaderCell>Date</TableHeaderCell>
            <TableHeaderCell>Workflow</TableHeaderCell>
            <TableHeaderCell>Step</TableHeaderCell>
            <TableHeaderCell>Kind</TableHeaderCell>
            <TableHeaderCell>Old → new selector</TableHeaderCell>
            <TableHeaderCell>Result</TableHeaderCell>
          </tr>
        </TableHead>
        <TableBody>
          {heals.map((heal) => (
            <TableRow key={heal.id}>
              <TableCell className="text-sm text-fg-muted">{formatTimestamp(heal.created_at)}</TableCell>
              <TableCell className="font-medium">{heal.workflow_name}</TableCell>
              <TableCell className="font-mono text-sm">
                {heal.step_order !== null ? String(heal.step_order).padStart(2, "0") : "—"}
              </TableCell>
              <TableCell className="text-sm text-fg-muted">{HEAL_KIND_LABEL[heal.kind]}</TableCell>
              <TableCell className="font-mono text-xs">
                {heal.old_selector ? (
                  <div className="text-failed line-through">{heal.old_selector}</div>
                ) : null}
                <div className="text-success">→ {heal.new_selector ?? "—"}</div>
              </TableCell>
              <TableCell>
                <div className="flex items-center gap-2">
                  <StatusBadge
                    status={heal.verified ? "verified" : "rejected"}
                    label={heal.rolled_back ? "Rolled back" : undefined}
                  />
                  <button
                    type="button"
                    onClick={() => onSelect(heal.id)}
                    aria-label={`View heal diff for ${heal.workflow_name}`}
                    className="text-sm font-medium text-accent-text hover:underline focus-visible:outline-none focus-visible:underline"
                  >
                    View diff
                  </button>
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <PaginationBar page={page} pageSize={pageSize} total={total} onPageChange={onPageChange} />
    </Card>
  );
}
