import { useQuery } from "@tanstack/react-query";

import { ApiError, apiRequest, buildQuery } from "../client";
import { queryKeys } from "../queryKeys";
import type { HealRead, PageResponse, RunRead, WorkflowRead } from "../types";

const ACTIVE_RUN_POLL_MS = 2000;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export type AttentionItem =
  | {
      kind: "paused_run";
      runId: string;
      workflowId: string | null;
      workflowName: string;
      currentStep: number | null;
      reason: string;
      timestamp: string;
    }
  | {
      kind: "breaker_tripped";
      workflowId: string;
      workflowName: string;
      reason: string;
      timestamp: string;
    };

export type OverviewStats = {
  runsToday: number;
  scheduledToday: number;
  manualToday: number;
  successRate7d: number | null;
  passed7d: number;
  finished7d: number;
  heals7d: number;
  verifiedHeals7d: number;
  rolledBackHeals7d: number;
  pausedCount: number;
  trippedCount: number;
  attentionCount: number;
  needsAttention: AttentionItem[];
  recentRuns: RunRead[];
  hasActiveRuns: boolean;
  nextScheduledWorkflow: WorkflowRead | null;
  hasAnyData: boolean;
};

function isSameLocalDay(iso: string, now: Date): boolean {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return false;
  }
  return (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  );
}

function isWithinSevenDays(iso: string, nowMs: number): boolean {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) {
    return false;
  }
  return nowMs - ms <= SEVEN_DAYS_MS;
}

export function computeOverviewStats(
  runs: RunRead[],
  workflows: WorkflowRead[],
  heals: HealRead[],
  now: Date = new Date(),
  pausedRunsOverride?: RunRead[],
  pausedTotalOverride?: number,
): OverviewStats {
  const nowMs = now.getTime();
  const todayRuns = runs.filter((run) => isSameLocalDay(run.queued_at, now));
  const scheduledToday = todayRuns.filter((run) => run.trigger === "scheduled").length;
  const manualToday = todayRuns.filter((run) => run.trigger === "manual").length;

  const runs7d = runs.filter((run) => isWithinSevenDays(run.queued_at, nowMs));
  const finished7dList = runs7d.filter(
    (run) => run.status === "success" || run.status === "failed",
  );
  const passed7d = finished7dList.filter((run) => run.status === "success").length;
  const successRate7d =
    finished7dList.length > 0 ? passed7d / finished7dList.length : null;

  const heals7dList = heals.filter((heal) => isWithinSevenDays(heal.created_at, nowMs));
  const verifiedHeals7d = heals7dList.filter((heal) => heal.verified && !heal.rolled_back).length;
  const rolledBackHeals7d = heals7dList.filter((heal) => heal.rolled_back).length;

  const pausedRuns = pausedRunsOverride ?? runs.filter((run) => run.status === "paused");
  const pausedCount = pausedTotalOverride ?? pausedRuns.length;
  const trippedWorkflows = workflows.filter((workflow) => workflow.breaker_tripped);

  const needsAttention: AttentionItem[] = [
    ...pausedRuns.map(
      (run): AttentionItem => ({
        kind: "paused_run",
        runId: run.id,
        workflowId: run.workflow_id,
        workflowName: run.workflow_name,
        currentStep: run.current_step,
        reason: run.pause_reason ?? "Paused and waiting for human takeover",
        timestamp: run.started_at ?? run.queued_at,
      }),
    ),
    ...trippedWorkflows.map(
      (workflow): AttentionItem => ({
        kind: "breaker_tripped",
        workflowId: workflow.id,
        workflowName: workflow.name,
        reason: "Disabled automatically after consecutive step failures",
        timestamp: workflow.updated_at,
      }),
    ),
  ];

  const nextScheduledWorkflow =
    workflows.find((workflow) => workflow.is_active && Boolean(workflow.schedule_cron)) ?? null;

  const hasActiveRuns = runs.some(
    (run) =>
      run.status === "queued" || run.status === "running" || run.status === "paused",
  );

  return {
    runsToday: todayRuns.length,
    scheduledToday,
    manualToday,
    successRate7d,
    passed7d,
    finished7d: finished7dList.length,
    heals7d: heals7dList.length,
    verifiedHeals7d,
    rolledBackHeals7d,
    pausedCount,
    trippedCount: trippedWorkflows.length,
    attentionCount: pausedCount + trippedWorkflows.length,
    needsAttention,
    recentRuns: runs.slice(0, 5),
    hasActiveRuns,
    nextScheduledWorkflow,
    hasAnyData: runs.length > 0 || workflows.length > 0 || pausedCount > 0,
  };
}

export function usePausedRunsCount() {
  return useQuery<number, ApiError>({
    queryKey: queryKeys.runs.pausedCount,
    queryFn: async () => {
      const page = await apiRequest<PageResponse<RunRead>>(
        `/runs${buildQuery({ status: "paused", page: 1, page_size: 1 })}`,
      );
      return page.total;
    },
    refetchInterval: 10_000,
    staleTime: 5_000,
  });
}

export function useOverviewData() {
  return useQuery<OverviewStats, ApiError>({
    queryKey: queryKeys.overview,
    queryFn: async () => {
      const [runsPage, pausedPage, workflowsPage, healsPage] = await Promise.all([
        apiRequest<PageResponse<RunRead>>(`/runs${buildQuery({ page: 1, page_size: 50 })}`),
        apiRequest<PageResponse<RunRead>>(
          `/runs${buildQuery({ status: "paused", page: 1, page_size: 50 })}`,
        ),
        apiRequest<PageResponse<WorkflowRead>>(
          `/workflows${buildQuery({ page: 1, page_size: 50 })}`,
        ),
        apiRequest<PageResponse<HealRead>>(`/heals${buildQuery({ page: 1, page_size: 50 })}`),
      ]);
      return computeOverviewStats(
        runsPage.items,
        workflowsPage.items,
        healsPage.items,
        new Date(),
        pausedPage.items,
        pausedPage.total,
      );
    },
    refetchInterval: (query) => {
      const data = query.state.data;
      if (!data) {
        return false;
      }
      return data.pausedCount > 0 || data.hasActiveRuns ? ACTIVE_RUN_POLL_MS : false;
    },
  });
}
