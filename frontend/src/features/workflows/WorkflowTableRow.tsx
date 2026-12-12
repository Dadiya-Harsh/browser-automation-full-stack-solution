import { Calendar, FileText, Play, RotateCcw } from "lucide-react";
import { Link } from "react-router-dom";

import type { WorkflowRead } from "../../api/types";
import { Button } from "../../components/Button";
import { StatusBadge } from "../../components/StatusBadge";
import { TableCell, TableRow } from "../../components/Table";
import { Toggle } from "../../components/Toggle";
import { WorkflowRowMenu } from "./WorkflowRowMenu";
import { extractHostname, formatCronSummary } from "./workflowHelpers";

export type WorkflowTableRowProps = {
  workflow: WorkflowRead;
  profileName?: string;
  isRunning: boolean;
  isToggling: boolean;
  isDuplicating: boolean;
  isResetting: boolean;
  onToggleActive: (workflow: WorkflowRead, nextActive: boolean) => void;
  onRunNow: (workflow: WorkflowRead) => void;
  onDuplicate: (workflow: WorkflowRead) => void;
  onDelete: (workflow: WorkflowRead) => void;
  onResetBreaker: (workflow: WorkflowRead) => void;
};

export function WorkflowTableRow({
  workflow,
  profileName,
  isRunning,
  isToggling,
  isDuplicating,
  isResetting,
  onToggleActive,
  onRunNow,
  onDuplicate,
  onDelete,
  onResetBreaker,
}: WorkflowTableRowProps) {
  const hostname = extractHostname(workflow.start_url);
  const canRun = workflow.is_active && !workflow.breaker_tripped;

  return (
    <TableRow>
      <TableCell className="max-w-[260px]">
        <div className="space-y-1">
          <Link
            to={`/workflows/${workflow.id}`}
            className="block truncate font-medium text-fg hover:text-accent-text focus-visible:outline-none focus-visible:underline"
          >
            {workflow.name}
          </Link>
          {workflow.breaker_tripped ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span title="Failed consecutive runs. Scheduling was turned off so it stops hitting the site. Open the last run, fix the step, then reset the breaker.">
                <StatusBadge status="breaker_tripped" />
              </span>
              <Button
                variant="ghost"
                size="sm"
                loading={isResetting}
                onClick={() => onResetBreaker(workflow)}
                leftIcon={<RotateCcw className="h-3 w-3" aria-hidden="true" />}
                className="h-6 px-1.5 text-xs text-paused hover:bg-paused-soft"
              >
                Reset breaker
              </Button>
            </div>
          ) : null}
        </div>
      </TableCell>

      <TableCell className="max-w-[180px] truncate text-sm text-fg-muted">
        <span title={workflow.start_url}>{hostname}</span>
      </TableCell>

      <TableCell className="max-w-[190px] text-sm text-fg-muted">
        {profileName ? (
          <span className="inline-flex items-center gap-1.5 truncate">
            <FileText className="h-3.5 w-3.5 shrink-0 text-fg-subtle" aria-hidden="true" />
            <span className="truncate">{profileName}</span>
          </span>
        ) : (
          <span className="text-fg-subtle">—</span>
        )}
      </TableCell>

      <TableCell className="whitespace-nowrap text-sm text-fg-muted">
        {workflow.schedule_cron ? (
          <span className="inline-flex items-center gap-1.5" title={workflow.schedule_cron}>
            <Calendar className="h-3.5 w-3.5 text-fg-subtle" aria-hidden="true" />
            <span>{formatCronSummary(workflow.schedule_cron)}</span>
          </span>
        ) : (
          <span>Manual</span>
        )}
      </TableCell>

      <TableCell>
        {workflow.last_run ? (
          <Link
            to={`/runs/${workflow.last_run.id}`}
            className="inline-flex rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <StatusBadge status={workflow.last_run.status} />
          </Link>
        ) : (
          <span className="text-sm text-fg-subtle">Never run</span>
        )}
      </TableCell>

      <TableCell>
        <Toggle
          checked={workflow.is_active}
          disabled={isToggling || workflow.breaker_tripped}
          ariaLabel={`Active status for ${workflow.name}`}
          onChange={(nextActive) => onToggleActive(workflow, nextActive)}
        />
      </TableCell>

      <TableCell className="text-right">
        <div className="inline-flex items-center justify-end gap-1.5">
          <Button
            variant="secondary"
            size="sm"
            disabled={!canRun}
            loading={isRunning}
            title={
              workflow.breaker_tripped
                ? "Reset the circuit breaker before running"
                : !workflow.is_active
                  ? "Enable Active before running"
                  : undefined
            }
            leftIcon={<Play className="h-3 w-3" aria-hidden="true" />}
            onClick={() => onRunNow(workflow)}
          >
            Run now
          </Button>
          <WorkflowRowMenu
            workflow={workflow}
            onDuplicate={onDuplicate}
            onDelete={onDelete}
            onResetBreaker={onResetBreaker}
            isDuplicating={isDuplicating}
            isResetting={isResetting}
          />
        </div>
      </TableCell>
    </TableRow>
  );
}
