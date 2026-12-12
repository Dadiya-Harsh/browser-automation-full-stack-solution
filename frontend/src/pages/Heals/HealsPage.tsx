import { useState } from "react";
import { Sparkles } from "lucide-react";

import { useHeals } from "../../api/hooks/useHeals";
import { useWorkflowFilterOptions } from "../../api/hooks/useWorkflows";
import { Button } from "../../components/Button";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { Select } from "../../components/Select";
import { HealDrawer } from "../../features/heals/HealDrawer";
import { HealsTable } from "../../features/heals/HealsTable";
import { RunsSkeleton } from "../../features/runs/RunsSkeleton";

const PAGE_SIZE = 20;

type ResultFilter = "any" | "verified" | "rejected";

export function HealsPage() {
  const [workflowId, setWorkflowId] = useState("");
  const [result, setResult] = useState<ResultFilter>("any");
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const healsQuery = useHeals({
    page,
    page_size: PAGE_SIZE,
    workflow_id: workflowId || undefined,
    verified: result === "any" ? undefined : result === "verified",
  });
  const workflowsQuery = useWorkflowFilterOptions();
  const hasFilter = workflowId !== "" || result !== "any";
  const items = healsQuery.data?.items ?? [];

  function clearFilters() {
    setWorkflowId("");
    setResult("any");
    setPage(1);
  }

  let content;
  if (healsQuery.isError) {
    content = (
      <ErrorState
        title="Couldn't load heal history"
        message={healsQuery.error.message}
        code={healsQuery.error.code}
        onRetry={() => void healsQuery.refetch()}
      />
    );
  } else if (healsQuery.isLoading) {
    content = <RunsSkeleton />;
  } else if (items.length === 0) {
    content = (
      <EmptyState
        icon={<Sparkles className="h-5 w-5" aria-hidden="true" />}
        title={hasFilter ? "No matching heals" : "No heals yet"}
        description={
          hasFilter
            ? "Try adjusting your filters."
            : "When a selector breaks and the AI repairs it, the change is listed here."
        }
        actions={
          hasFilter ? (
            <Button variant="secondary" onClick={clearFilters}>
              Clear filters
            </Button>
          ) : undefined
        }
      />
    );
  } else {
    content = (
      <HealsTable
        heals={items}
        page={healsQuery.data?.page ?? page}
        pageSize={PAGE_SIZE}
        total={healsQuery.data?.total ?? 0}
        onPageChange={setPage}
        onSelect={setSelectedId}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="w-56">
          <Select
            aria-label="Filter by workflow"
            value={workflowId}
            onChange={(event) => {
              setWorkflowId(event.target.value);
              setPage(1);
            }}
          >
            <option value="">Workflow: All</option>
            {(workflowsQuery.data?.items ?? []).map((workflow) => (
              <option key={workflow.id} value={workflow.id}>
                {workflow.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="w-40">
          <Select
            aria-label="Filter by result"
            value={result}
            onChange={(event) => {
              setResult(event.target.value as ResultFilter);
              setPage(1);
            }}
          >
            <option value="any">Result: Any</option>
            <option value="verified">Result: Verified</option>
            <option value="rejected">Result: Rejected</option>
          </Select>
        </div>
      </div>
      {content}
      <HealDrawer healId={selectedId} onClose={() => setSelectedId(null)} />
    </div>
  );
}
