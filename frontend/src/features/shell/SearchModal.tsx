import { useState } from "react";
import { ArrowRight, GitBranch, PlayCircle, Search } from "lucide-react";
import { useNavigate } from "react-router-dom";

import { useRuns } from "../../api/hooks/useRuns";
import { useWorkflows } from "../../api/hooks/useWorkflows";
import { Modal } from "../../components/Modal";
import { Skeleton } from "../../components/Skeleton";
import { StatusBadge } from "../../components/StatusBadge";
import { formatShortId } from "../../lib/formatters";

export type SearchModalProps = {
  open: boolean;
  onClose: () => void;
};

export function SearchModal({ open, onClose }: SearchModalProps) {
  const [query, setQuery] = useState("");
  const navigate = useNavigate();

  const trimmed = query.trim();

  const workflowsQuery = useWorkflows({
    q: trimmed || undefined,
    page: 1,
    page_size: 5,
    enabled: open,
  });

  const runsQuery = useRuns({
    q: trimmed || undefined,
    page: 1,
    page_size: 5,
    enabled: open,
  });

  const workflows = workflowsQuery.data?.items ?? [];
  const runs = runsQuery.data?.items ?? [];

  function handleClose() {
    setQuery("");
    onClose();
  }

  function handleSelect(path: string) {
    setQuery("");
    onClose();
    navigate(path);
  }

  return (
    <Modal open={open} onClose={handleClose} title="Quick search" maxWidthClass="max-w-lg">
      <div className="space-y-4">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-fg-subtle"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search workflows or runs..."
            aria-label="Search workflows or runs"
            className="h-9 w-full rounded border border-border bg-bg pl-9 pr-3 text-base text-fg placeholder:text-fg-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent"
          />
        </div>

        <div className="max-h-72 space-y-4 overflow-y-auto">
          <div>
            <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-fg-subtle">
              Workflows
            </p>
            {workflowsQuery.isLoading ? (
              <div className="space-y-1.5">
                <Skeleton className="h-8 w-full" />
                <Skeleton className="h-8 w-full" />
              </div>
            ) : workflowsQuery.isError ? (
              <p className="text-xs text-failed">{workflowsQuery.error.message}</p>
            ) : workflows.length === 0 ? (
              <p className="text-xs text-fg-muted">No matching workflows.</p>
            ) : (
              <ul className="space-y-1">
                {workflows.map((workflow) => (
                  <li key={workflow.id}>
                    <button
                      type="button"
                      onClick={() => handleSelect(`/workflows/${workflow.id}`)}
                      className="flex w-full items-center justify-between rounded px-2.5 py-2 text-left text-sm hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      <span className="flex items-center gap-2 truncate">
                        <GitBranch className="h-3.5 w-3.5 shrink-0 text-fg-subtle" aria-hidden="true" />
                        <span className="truncate font-medium text-fg">{workflow.name}</span>
                      </span>
                      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-fg-subtle" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div>
            <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-fg-subtle">
              Recent runs
            </p>
            {runsQuery.isLoading ? (
              <div className="space-y-1.5">
                <Skeleton className="h-8 w-full" />
                <Skeleton className="h-8 w-full" />
              </div>
            ) : runsQuery.isError ? (
              <p className="text-xs text-failed">{runsQuery.error.message}</p>
            ) : runs.length === 0 ? (
              <p className="text-xs text-fg-muted">No matching runs.</p>
            ) : (
              <ul className="space-y-1">
                {runs.map((run) => (
                  <li key={run.id}>
                    <button
                      type="button"
                      onClick={() => handleSelect(`/runs/${run.id}`)}
                      className="flex w-full items-center justify-between rounded px-2.5 py-2 text-left text-sm hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <PlayCircle className="h-3.5 w-3.5 shrink-0 text-fg-subtle" aria-hidden="true" />
                        <span className="font-mono text-xs text-accent-text">
                          {formatShortId(run.id)}
                        </span>
                        <span className="truncate text-fg">{run.workflow_name}</span>
                      </span>
                      <StatusBadge status={run.status} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
