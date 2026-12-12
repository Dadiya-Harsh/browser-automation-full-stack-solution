import { Search } from "lucide-react";

import type { RunStatus, RunTrigger, WorkflowRead } from "../../api/types";
import { Select } from "../../components/Select";

export type RunStatusFilter = RunStatus | "all";
export type RunTriggerFilter = RunTrigger | "all";

export type RunsFilterBarProps = {
  search: string;
  onSearchChange: (value: string) => void;
  status: RunStatusFilter;
  onStatusChange: (value: RunStatusFilter) => void;
  workflowId: string;
  onWorkflowChange: (value: string) => void;
  trigger: RunTriggerFilter;
  onTriggerChange: (value: RunTriggerFilter) => void;
  workflows: WorkflowRead[];
};

const STATUS_OPTIONS: { value: RunStatusFilter; label: string }[] = [
  { value: "all", label: "Status: All" },
  { value: "queued", label: "Status: Queued" },
  { value: "running", label: "Status: Running" },
  { value: "paused", label: "Status: Paused" },
  { value: "success", label: "Status: Success" },
  { value: "failed", label: "Status: Failed" },
  { value: "cancelled", label: "Status: Cancelled" },
];

export function RunsFilterBar({
  search,
  onSearchChange,
  status,
  onStatusChange,
  workflowId,
  onWorkflowChange,
  trigger,
  onTriggerChange,
  workflows,
}: RunsFilterBarProps) {
  return (
    <div className="flex flex-wrap items-center gap-2.5">
      <div className="relative w-72 max-w-full">
        <Search
          className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-fg-subtle"
          aria-hidden="true"
        />
        <input
          type="search"
          value={search}
          onChange={(event) => onSearchChange(event.target.value)}
          placeholder="Search by run ID or workflow"
          aria-label="Search runs"
          className="h-9 w-full rounded border border-border bg-panel pl-9 pr-3 text-base text-fg placeholder:text-fg-subtle transition-colors hover:border-border-strong focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent"
        />
      </div>
      <div className="w-40">
        <Select
          aria-label="Filter by status"
          value={status}
          onChange={(event) => onStatusChange(event.target.value as RunStatusFilter)}
        >
          {STATUS_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      </div>
      <div className="w-52">
        <Select
          aria-label="Filter by workflow"
          value={workflowId}
          onChange={(event) => onWorkflowChange(event.target.value)}
        >
          <option value="">Workflow: All</option>
          {workflows.map((workflow) => (
            <option key={workflow.id} value={workflow.id}>
              {workflow.name}
            </option>
          ))}
        </Select>
      </div>
      <div className="w-40">
        <Select
          aria-label="Filter by trigger"
          value={trigger}
          onChange={(event) => onTriggerChange(event.target.value as RunTriggerFilter)}
        >
          <option value="all">Trigger: Any</option>
          <option value="manual">Trigger: Manual</option>
          <option value="scheduled">Trigger: Scheduled</option>
        </Select>
      </div>
    </div>
  );
}
