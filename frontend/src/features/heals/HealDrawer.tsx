import { Link } from "react-router-dom";

import { useHealDetail } from "../../api/hooks/useHeals";
import { Drawer } from "../../components/Drawer";
import { ErrorState } from "../../components/ErrorState";
import { Skeleton } from "../../components/Skeleton";
import { formatShortId, formatTimestamp } from "../../lib/formatters";
import { HealDiffPanel } from "./HealDiffPanel";
import { useRollbackAction } from "./useRollbackAction";

export type HealDrawerProps = {
  healId: string | null;
  onClose: () => void;
};

export function HealDrawer({ healId, onClose }: HealDrawerProps) {
  const healQuery = useHealDetail(healId);
  const rollback = useRollbackAction();
  const heal = healQuery.data;
  const stepLabel = heal?.step_order !== null && heal?.step_order !== undefined
    ? ` · step ${String(heal.step_order).padStart(2, "0")}`
    : "";

  return (
    <Drawer
      open={healId !== null}
      onClose={onClose}
      title={`Heal diff${stepLabel}`}
      subtitle={heal ? `${heal.workflow_name} · ${formatTimestamp(heal.created_at)}` : undefined}
      widthClass="w-full max-w-[560px]"
    >
      {healQuery.isLoading ? <Skeleton className="h-64 w-full" /> : null}
      {healQuery.isError ? (
        <ErrorState
          title="Couldn't load heal"
          message={healQuery.error.message}
          code={healQuery.error.code}
          onRetry={() => void healQuery.refetch()}
        />
      ) : null}
      {heal ? (
        <div className="space-y-4">
          {heal.run_id ? (
            <Link
              to={`/runs/${heal.run_id}`}
              className="text-sm text-accent-text hover:underline"
            >
              Run {formatShortId(heal.run_id)}
            </Link>
          ) : null}
          <HealDiffPanel
            heal={heal}
            rollbackPending={rollback.isPending}
            onRollback={() => rollback.run(heal.id)}
          />
          {heal.pruned_dom ? (
            <details className="text-sm">
              <summary className="cursor-pointer text-fg-muted">
                Pruned DOM ({heal.pruned_dom.element_count} elements)
              </summary>
              <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-subtle p-3 font-mono text-xs text-fg">
                {heal.pruned_dom.lines.join("\n")}
              </pre>
            </details>
          ) : null}
        </div>
      ) : null}
    </Drawer>
  );
}
