import { useState } from "react";
import { Play } from "lucide-react";

import { useRuns } from "../../api/hooks/useRuns";
import { useWorkflowFilterOptions } from "../../api/hooks/useWorkflows";
import { Button } from "../../components/Button";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { LinkButton } from "../../components/LinkButton";
import {
  RunsFilterBar,
  type RunStatusFilter,
  type RunTriggerFilter,
} from "../../features/runs/RunsFilterBar";
import { RunsSkeleton } from "../../features/runs/RunsSkeleton";
import { RunsTable } from "../../features/runs/RunsTable";

const PAGE_SIZE = 20;

export function RunsPage() {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<RunStatusFilter>("all");
  const [workflowId, setWorkflowId] = useState("");
  const [trigger, setTrigger] = useState<RunTriggerFilter>("all");
  const [page, setPage] = useState(1);

  const trimmedSearch = search.trim();
  const hasFilter =
    trimmedSearch.length > 0 || status !== "all" || workflowId !== "" || trigger !== "all";

  const runsQuery = useRuns({
    page,
    page_size: PAGE_SIZE,
    q: trimmedSearch || undefined,
    status: status === "all" ? undefined : status,
    workflow_id: workflowId || undefined,
    trigger: trigger === "all" ? undefined : trigger,
  });
  const workflowsQuery = useWorkflowFilterOptions();

  function updateFilter<T>(setter: (value: T) => void) {
    return (value: T) => {
      setter(value);
      setPage(1);
    };
  }

  function clearFilters() {
    setSearch("");
    setStatus("all");
    setWorkflowId("");
    setTrigger("all");
    setPage(1);
  }

  const items = runsQuery.data?.items ?? [];

  let content;
  if (runsQuery.isError) {
    content = (
      <ErrorState
        title="Couldn't load runs"
        message={runsQuery.error.message}
        code={runsQuery.error.code}
        onRetry={() => void runsQuery.refetch()}
      />
    );
  } else if (runsQuery.isLoading) {
    content = <RunsSkeleton />;
  } else if (items.length === 0) {
    content = hasFilter ? (
      <EmptyState
        icon={<Play className="h-5 w-5" aria-hidden="true" />}
        title="No matching runs"
        description="Try adjusting your search or filters."
        actions={
          <Button variant="secondary" onClick={clearFilters}>
            Clear filters
          </Button>
        }
      />
    ) : (
      <EmptyState
        icon={<Play className="h-5 w-5" aria-hidden="true" />}
        title="No runs yet"
        description="Runs show up here once you start a workflow."
        actions={
          <LinkButton to="/workflows" variant="primary">
            Go to workflows
          </LinkButton>
        }
      />
    );
  } else {
    content = (
      <RunsTable
        runs={items}
        page={runsQuery.data?.page ?? page}
        pageSize={PAGE_SIZE}
        total={runsQuery.data?.total ?? 0}
        onPageChange={setPage}
      />
    );
  }

  return (
    <div className="space-y-4">
      <RunsFilterBar
        search={search}
        onSearchChange={updateFilter(setSearch)}
        status={status}
        onStatusChange={updateFilter(setStatus)}
        workflowId={workflowId}
        onWorkflowChange={updateFilter(setWorkflowId)}
        trigger={trigger}
        onTriggerChange={updateFilter(setTrigger)}
        workflows={workflowsQuery.data?.items ?? []}
      />
      {content}
    </div>
  );
}
