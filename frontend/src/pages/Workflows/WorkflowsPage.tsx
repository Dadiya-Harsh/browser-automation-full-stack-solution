import { useState } from "react";
import { GitBranch, Plus } from "lucide-react";

import { useWorkflowOptions } from "../../api/hooks/useWorkflowOptions";
import { useWorkflows } from "../../api/hooks/useWorkflows";
import type { WorkflowRead } from "../../api/types";
import { Button } from "../../components/Button";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { LinkButton } from "../../components/LinkButton";
import { DeleteWorkflowModal } from "../../features/workflows/DeleteWorkflowModal";
import {
  WorkflowsFilterBar,
  type LastRunFilter,
  type ScheduleFilter,
} from "../../features/workflows/WorkflowsFilterBar";
import { WorkflowsPagination } from "../../features/workflows/WorkflowsPagination";
import { WorkflowsSkeleton } from "../../features/workflows/WorkflowsSkeleton";
import { WorkflowsTable } from "../../features/workflows/WorkflowsTable";
import { useWorkflowListActions } from "../../features/workflows/useWorkflowListActions";

const DEFAULT_PAGE_SIZE = 10;
const CLIENT_FILTER_FETCH_SIZE = 100;

function matchesFilters(
  workflow: WorkflowRead,
  lastRunFilter: LastRunFilter,
  scheduleFilter: ScheduleFilter,
): boolean {
  if (lastRunFilter === "never" && workflow.last_run !== null) {
    return false;
  }
  if (
    lastRunFilter !== "all" &&
    lastRunFilter !== "never" &&
    workflow.last_run?.status !== lastRunFilter
  ) {
    return false;
  }
  if (scheduleFilter === "scheduled" && !workflow.schedule_cron) {
    return false;
  }
  if (scheduleFilter === "manual" && Boolean(workflow.schedule_cron)) {
    return false;
  }
  return true;
}

export function WorkflowsPage() {
  const [search, setSearch] = useState("");
  const [lastRunFilter, setLastRunFilter] = useState<LastRunFilter>("all");
  const [scheduleFilter, setScheduleFilter] = useState<ScheduleFilter>("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);

  const hasClientFilters = lastRunFilter !== "all" || scheduleFilter !== "all";
  const trimmedSearch = search.trim();
  const hasAnyFilter = trimmedSearch.length > 0 || hasClientFilters;

  const workflowsQuery = useWorkflows({
    page: hasClientFilters ? 1 : page,
    page_size: hasClientFilters ? CLIENT_FILTER_FETCH_SIZE : pageSize,
    q: trimmedSearch || undefined,
  });

  const { profiles } = useWorkflowOptions();
  const profileNameById = new Map(profiles.map((profile) => [profile.id, profile.name]));
  const actions = useWorkflowListActions();

  function clearFilters() {
    setSearch("");
    setLastRunFilter("all");
    setScheduleFilter("all");
    setPage(1);
  }

  if (workflowsQuery.isLoading && !hasAnyFilter) {
    return <WorkflowsSkeleton />;
  }

  if (workflowsQuery.isError) {
    return (
      <ErrorState
        title="Couldn't load workflows"
        message={workflowsQuery.error.message}
        code={workflowsQuery.error.code}
        onRetry={() => void workflowsQuery.refetch()}
      />
    );
  }

  const rawItems = workflowsQuery.data?.items ?? [];
  const filteredItems = hasClientFilters
    ? rawItems.filter((item) => matchesFilters(item, lastRunFilter, scheduleFilter))
    : rawItems;
  const totalCount = hasClientFilters ? filteredItems.length : (workflowsQuery.data?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const safePage = Math.min(page, totalPages);
  const displayedItems = hasClientFilters
    ? filteredItems.slice((safePage - 1) * pageSize, safePage * pageSize)
    : filteredItems;

  return (
    <div className="space-y-4">
      <WorkflowsFilterBar
        search={search}
        onSearchChange={(value) => {
          setSearch(value);
          setPage(1);
        }}
        lastRunFilter={lastRunFilter}
        onLastRunFilterChange={(value) => {
          setLastRunFilter(value);
          setPage(1);
        }}
        scheduleFilter={scheduleFilter}
        onScheduleFilterChange={(value) => {
          setScheduleFilter(value);
          setPage(1);
        }}
      />

      {workflowsQuery.isLoading ? (
        <WorkflowsSkeleton showFilterBar={false} />
      ) : displayedItems.length === 0 ? (
        hasAnyFilter ? (
          <EmptyState
            icon={<GitBranch className="h-5 w-5" aria-hidden="true" />}
            title="No matching workflows"
            description="Try adjusting your search or filter criteria."
            actions={
              <Button variant="secondary" onClick={clearFilters}>
                Clear filters
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<GitBranch className="h-5 w-5" aria-hidden="true" />}
            title="No workflows yet"
            description="Build a reusable browser workflow with self-healing selectors and optional scheduling."
            actions={
              <LinkButton
                to="/workflows/new"
                variant="primary"
                leftIcon={<Plus className="h-4 w-4" aria-hidden="true" />}
              >
                New workflow
              </LinkButton>
            }
          />
        )
      ) : (
        <>
          <WorkflowsTable
            workflows={displayedItems}
            profileNameById={profileNameById}
            runningWorkflowId={actions.runningId}
            togglingWorkflowId={actions.togglingId}
            duplicatingWorkflowId={actions.duplicatingId}
            resettingWorkflowId={actions.resettingId}
            onToggleActive={(w, next) => void actions.handleToggleActive(w, next)}
            onRunNow={(w) => void actions.handleRunNow(w)}
            onDuplicate={(w) => void actions.handleDuplicate(w)}
            onDelete={actions.openDeleteModal}
            onResetBreaker={(w) => void actions.handleResetBreaker(w)}
          />

          <WorkflowsPagination
            page={safePage}
            pageSize={pageSize}
            total={totalCount}
            onPageChange={setPage}
            onPageSizeChange={(nextSize) => {
              setPageSize(nextSize);
              setPage(1);
            }}
          />
        </>
      )}

      <DeleteWorkflowModal
        workflow={actions.deleteTarget}
        errorMessage={actions.deleteError}
        isDeleting={actions.isDeleting}
        onClose={actions.closeDeleteModal}
        onConfirm={() =>
          void actions.handleConfirmDelete(() => {
            if (displayedItems.length === 1 && safePage > 1) {
              setPage(safePage - 1);
            }
          })
        }
      />
    </div>
  );
}
