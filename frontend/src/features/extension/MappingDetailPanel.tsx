import { Check, ArrowRight, Pause, X } from "lucide-react";

import { useMapping } from "../../api/hooks/useMappings";
import { Button } from "../../components/Button";
import { ErrorState } from "../../components/ErrorState";
import { Skeleton } from "../../components/Skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "../../components/Table";
import { cn } from "../../lib/cn";
import { formatTimestamp } from "../../lib/formatters";
import { fieldOutcome, fieldValueText, OUTCOME_LABELS, type FieldOutcome } from "./mappingFieldView";

const OUTCOME_CHIP: Record<FieldOutcome, { classes: string; Icon: typeof Check }> = {
  filled: { classes: "border-success-border bg-success-soft text-success", Icon: Check },
  edited: { classes: "border-paused-border bg-paused-soft text-paused", Icon: Pause },
  empty: { classes: "border-border bg-subtle text-fg-muted", Icon: ArrowRight },
  failed: { classes: "border-failed-border bg-failed-soft text-failed", Icon: X },
};

export type MappingDetailPanelProps = {
  id: string;
  onClose: () => void;
};

export function MappingDetailPanel({ id, onClose }: MappingDetailPanelProps) {
  const query = useMapping(id);

  function renderBody() {
    if (query.isLoading) {
      return <Skeleton className="h-32 w-full" />;
    }
    if (query.isError) {
      return (
        <ErrorState
          title="Couldn't load field mapping"
          message={query.error.message}
          code={query.error.code}
          onRetry={() => void query.refetch()}
        />
      );
    }
    const fields = query.data?.fields ?? [];
    if (fields.length === 0) {
      return <p className="text-sm text-fg-muted">No fields were recorded for this page.</p>;
    }
    return (
      <Table>
        <TableHead>
          <tr>
            <TableHeaderCell className="px-0">Page field</TableHeaderCell>
            <TableHeaderCell>Profile key</TableHeaderCell>
            <TableHeaderCell>Value</TableHeaderCell>
            <TableHeaderCell>Result</TableHeaderCell>
          </tr>
        </TableHead>
        <TableBody>
          {fields.map((field) => {
            const outcome = fieldOutcome(field);
            const { classes, Icon } = OUTCOME_CHIP[outcome];
            return (
              <TableRow key={field.field_id}>
                <TableCell className="px-0 text-sm">{field.label ?? field.name ?? field.field_id}</TableCell>
                <TableCell className="font-mono text-xs text-accent-text">{field.source_key ?? "—"}</TableCell>
                <TableCell className="text-sm text-fg-muted">{fieldValueText(field)}</TableCell>
                <TableCell>
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium",
                      classes,
                    )}
                  >
                    <Icon className="h-3 w-3" aria-hidden="true" />
                    {OUTCOME_LABELS[outcome]}
                  </span>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    );
  }

  return (
    <section aria-label="Field mapping" className="border-t border-border px-5 py-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-fg">
          Field mapping
          {query.data ? (
            <span className="ml-2 font-mono text-xs font-normal text-fg-subtle">
              {query.data.page_url} · {formatTimestamp(query.data.created_at)}
            </span>
          ) : null}
        </h3>
        <Button variant="ghost" size="sm" aria-label="Close field mapping" onClick={onClose}>
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
      {renderBody()}
    </section>
  );
}
