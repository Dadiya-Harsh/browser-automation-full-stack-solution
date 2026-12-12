import { Plus, Search } from "lucide-react";

import { LinkButton } from "../../components/LinkButton";
import { Select } from "../../components/Select";

export type LastRunFilter =
  | "all"
  | "success"
  | "failed"
  | "paused"
  | "healed"
  | "running"
  | "queued"
  | "cancelled"
  | "never";

export type ScheduleFilter = "all" | "scheduled" | "manual";

export type WorkflowsFilterBarProps = {
  search: string;
  onSearchChange: (value: string) => void;
  lastRunFilter: LastRunFilter;
  onLastRunFilterChange: (value: LastRunFilter) => void;
  scheduleFilter: ScheduleFilter;
  onScheduleFilterChange: (value: ScheduleFilter) => void;
};

export function WorkflowsFilterBar({
  search,
  onSearchChange,
  lastRunFilter,
  onLastRunFilterChange,
  scheduleFilter,
  onScheduleFilterChange,
}: WorkflowsFilterBarProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative w-64 max-w-full">
          <Search
            className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-fg-subtle"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="Search workflows"
            aria-label="Search workflows"
            className="h-9 w-full rounded border border-border bg-panel pl-9 pr-3 text-base text-fg placeholder:text-fg-subtle transition-colors hover:border-border-strong focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent"
          />
        </div>

        <div className="w-40">
          <Select
            aria-label="Filter by last run"
            value={lastRunFilter}
            onChange={(event) => onLastRunFilterChange(event.target.value as LastRunFilter)}
          >
            <option value="all">Last run: Any</option>
            <option value="success">Last run: Success</option>
            <option value="failed">Last run: Failed</option>
            <option value="paused">Last run: Paused</option>
            <option value="running">Last run: Running</option>
            <option value="queued">Last run: Queued</option>
            <option value="cancelled">Last run: Cancelled</option>
            <option value="never">Last run: Never run</option>
          </Select>
        </div>

        <div className="w-40">
          <Select
            aria-label="Filter by schedule"
            value={scheduleFilter}
            onChange={(event) => onScheduleFilterChange(event.target.value as ScheduleFilter)}
          >
            <option value="all">Schedule: All</option>
            <option value="scheduled">Schedule: Scheduled</option>
            <option value="manual">Schedule: Manual</option>
          </Select>
        </div>
      </div>

      <LinkButton
        to="/workflows/new"
        variant="primary"
        size="lg"
        leftIcon={<Plus className="h-4 w-4" aria-hidden="true" />}
      >
        New workflow
      </LinkButton>
    </div>
  );
}
