import { useState } from "react";
import { useParams } from "react-router-dom";

import { isActiveRunStatus, useCancelRun, useRunDetail } from "../../api/hooks/useRuns";
import type { RunDetail } from "../../api/types";
import { Card } from "../../components/Card";
import { ConfirmDeleteModal } from "../../components/ConfirmDeleteModal";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { Skeleton } from "../../components/Skeleton";
import { useToast } from "../../context/ToastContext";
import { RunControls } from "../../features/runs/RunControls";
import { RunDownloadsCard } from "../../features/runs/RunDownloadsCard";
import { RunSummaryHeader } from "../../features/runs/RunSummaryHeader";
import { StepDetail } from "../../features/runs/StepDetail";
import { StepTimeline } from "../../features/runs/StepTimeline";

function defaultStepId(run: RunDetail): string | null {
  const current = run.steps.find((step) => step.order === run.current_step);
  const notable = run.steps.find((step) => step.status === "failed" || step.status === "healed");
  return (run.status === "paused" ? current : notable)?.id ?? run.steps[0]?.id ?? null;
}

function RunDetailSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading run">
      <Skeleton className="h-10 w-96" />
      <Skeleton className="h-96 w-full" />
    </div>
  );
}

export function RunDetailPage() {
  const { id } = useParams<{ id: string }>();
  const runQuery = useRunDetail(id);
  const cancel = useCancelRun(id ?? "");
  const { addToast } = useToast();
  const [pickedStepId, setPickedStepId] = useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);

  if (runQuery.isLoading) {
    return <RunDetailSkeleton />;
  }
  if (runQuery.isError || !runQuery.data) {
    return (
      <ErrorState
        title="Couldn't load run"
        message={runQuery.error?.message ?? "Run not found."}
        code={runQuery.error?.code}
        onRetry={() => void runQuery.refetch()}
      />
    );
  }

  const run = runQuery.data;
  const selectedStepId =
    run.steps.find((step) => step.id === pickedStepId)?.id ?? defaultStepId(run);
  const isActive = isActiveRunStatus(run.status);

  function handleCancel() {
    cancel.mutate(undefined, {
      onSuccess: () => {
        setCancelOpen(false);
        addToast({ variant: "success", title: "Run cancelled" });
      },
      onError: (error) => {
        setCancelOpen(false);
        addToast({ variant: "error", title: "Couldn't cancel run", description: error.message });
      },
    });
  }

  return (
    <div className="space-y-4">
      <RunSummaryHeader
        run={run}
        canCancel={isActive}
        cancelPending={cancel.isPending}
        onCancel={() => setCancelOpen(true)}
      />
      <ConfirmDeleteModal
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        title="Cancel this run?"
        description="The worker stops the run and it can't be continued."
        confirmLabel="Cancel run"
        onConfirm={handleCancel}
        onConfirmForce={handleCancel}
        isPending={cancel.isPending}
      />
      {run.status === "paused" ? <RunControls run={run} /> : null}

      {run.steps.length === 0 ? (
        <EmptyState
          title="No steps yet"
          description="Steps appear here as the worker starts the run."
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[20rem_1fr]">
          <Card className="p-2">
            <h3 className="px-3 py-2 text-sm font-semibold text-fg">Steps</h3>
            <StepTimeline steps={run.steps} selectedId={selectedStepId} onSelect={setPickedStepId} />
          </Card>
          <Card className="p-4">
            {selectedStepId ? <StepDetail key={selectedStepId} stepId={selectedStepId} runActive={isActive} /> : null}
          </Card>
        </div>
      )}
      <RunDownloadsCard runId={run.id} enabled={run.download_count > 0} />
    </div>
  );
}
