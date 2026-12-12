import type { OverviewStats } from "../../api/hooks/useOverview";
import { Card } from "../../components/Card";
import { cn } from "../../lib/cn";
import { formatPercent } from "../../lib/formatters";

export type OverviewStatsGridProps = {
  stats: OverviewStats;
};

function attentionSummary(stats: OverviewStats): string {
  if (stats.pausedCount > 0 && stats.trippedCount > 0) {
    return `${stats.pausedCount} paused · ${stats.trippedCount} breaker tripped`;
  }
  if (stats.pausedCount > 0) {
    return "Paused and waiting for a human";
  }
  if (stats.trippedCount > 0) {
    return "Disabled by circuit breaker";
  }
  return "All workflows healthy";
}

export function OverviewStatsGrid({ stats }: OverviewStatsGridProps) {
  const hasAttention = stats.attentionCount > 0;

  return (
    <section
      aria-label="Key metrics"
      className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
    >
      <Card className="p-4">
        <p className="text-xs font-medium text-fg-muted">Runs today</p>
        <p className="mt-2 text-2xl font-semibold text-fg">{stats.runsToday}</p>
        <p className="mt-1 text-xs text-fg-subtle">
          {stats.scheduledToday} scheduled · {stats.manualToday} manual
        </p>
      </Card>

      <Card className="p-4">
        <p className="text-xs font-medium text-fg-muted">Success rate · 7 days</p>
        <p className="mt-2 text-2xl font-semibold text-fg">
          {formatPercent(stats.successRate7d)}
        </p>
        <p className="mt-1 text-xs text-fg-subtle">
          {stats.finished7d > 0
            ? `${stats.passed7d} of ${stats.finished7d} runs finished`
            : "No finished runs yet"}
        </p>
      </Card>

      <Card className="p-4">
        <p className="text-xs font-medium text-fg-muted">Steps healed this week</p>
        <p
          className={cn(
            "mt-2 text-2xl font-semibold",
            stats.heals7d > 0 ? "text-healed" : "text-fg",
          )}
        >
          {stats.heals7d}
        </p>
        <p className="mt-1 text-xs text-fg-subtle">
          {stats.heals7d > 0
            ? `${stats.verifiedHeals7d} verified · ${stats.rolledBackHeals7d} rolled back`
            : "No AI repairs needed"}
        </p>
      </Card>

      <Card
        className={cn(
          "p-4",
          hasAttention ? "border-paused-border bg-paused-soft" : undefined,
        )}
      >
        <p className={cn("text-xs font-medium", hasAttention ? "text-paused" : "text-fg-muted")}>
          Runs needing attention
        </p>
        <p className={cn("mt-2 text-2xl font-semibold", hasAttention ? "text-paused" : "text-fg")}>
          {stats.attentionCount}
        </p>
        <p className={cn("mt-1 text-xs", hasAttention ? "text-paused" : "text-fg-subtle")}>
          {attentionSummary(stats)}
        </p>
      </Card>
    </section>
  );
}
