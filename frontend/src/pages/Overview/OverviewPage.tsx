import { Play, Upload } from "lucide-react";

import { useOverviewData } from "../../api/hooks/useOverview";
import { ErrorState } from "../../components/ErrorState";
import { LinkButton } from "../../components/LinkButton";
import { NeedsAttentionCard } from "../../features/overview/NeedsAttentionCard";
import { OnboardingCard } from "../../features/overview/OnboardingCard";
import { OverviewSkeleton } from "../../features/overview/OverviewSkeleton";
import { OverviewStatsGrid } from "../../features/overview/OverviewStatsGrid";
import { QuickActionsCard } from "../../features/overview/QuickActionsCard";
import { RecentRunsCard } from "../../features/overview/RecentRunsCard";

function formatHeaderDate(): string {
  return new Intl.DateTimeFormat(undefined, {
    weekday: "long",
    day: "numeric",
    month: "short",
  }).format(new Date());
}

export function OverviewPage() {
  const { data: stats, isLoading, isError, error, refetch } = useOverviewData();

  if (isLoading) {
    return <OverviewSkeleton />;
  }

  if (isError || !stats) {
    return (
      <ErrorState
        title="Couldn't load overview"
        message={error?.message ?? "Unexpected error while loading overview."}
        code={error?.code}
        onRetry={() => void refetch()}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-fg-muted">
          {formatHeaderDate()} · all times in local time
        </p>
        {stats.hasAnyData ? (
          <div className="flex flex-wrap items-center gap-2">
            <LinkButton
              to="/data?tab=documents&action=upload"
              variant="secondary"
              size="md"
              leftIcon={<Upload className="h-3.5 w-3.5" aria-hidden="true" />}
            >
              Upload document
            </LinkButton>
            <LinkButton
              to="/workflows"
              variant="primary"
              size="md"
              leftIcon={<Play className="h-3.5 w-3.5" aria-hidden="true" />}
            >
              Run a workflow
            </LinkButton>
          </div>
        ) : null}
      </div>

      <OverviewStatsGrid stats={stats} />

      {stats.hasAnyData ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <NeedsAttentionCard items={stats.needsAttention} />
          <QuickActionsCard nextScheduledWorkflow={stats.nextScheduledWorkflow} />
        </div>
      ) : (
        <OnboardingCard />
      )}

      <RecentRunsCard runs={stats.recentRuns} />
    </div>
  );
}
