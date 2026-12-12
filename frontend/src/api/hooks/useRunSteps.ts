import { useQuery } from "@tanstack/react-query";

import { ApiError, apiRequest } from "../client";
import { config } from "../../config";
import { queryKeys } from "../queryKeys";
import { RUN_POLL_INTERVAL_MS } from "./useRuns";
import type { PrunedDom, RunStepDetail } from "../types";

export function useRunStepDetail(id: string | null, poll = false) {
  return useQuery<RunStepDetail, ApiError>({
    queryKey: queryKeys.runSteps.detail(id ?? ""),
    queryFn: () => apiRequest<RunStepDetail>(`/run-steps/${id}`),
    enabled: id !== null,
    // Follow the run poll so status, attempts and heal data don't go stale while the run is active.
    refetchInterval: poll ? RUN_POLL_INTERVAL_MS : false,
  });
}

const NOT_FOUND_STATUS = 404;

export function useRunStepPrunedDom(id: string | null, enabled: boolean) {
  return useQuery<PrunedDom, ApiError>({
    queryKey: queryKeys.runSteps.prunedDom(id ?? ""),
    queryFn: () => apiRequest<PrunedDom>(`/run-steps/${id}/pruned-dom`),
    enabled: id !== null && enabled,
    // A 404 means none was saved for this step, so retrying cannot help.
    retry: (failureCount, error) => error.status !== NOT_FOUND_STATUS && failureCount < 1,
  });
}

export function runStepScreenshotUrl(id: string): string {
  return `${config.apiBaseUrl}/run-steps/${id}/screenshot`;
}

export function runStepDomUrl(id: string): string {
  return `${config.apiBaseUrl}/run-steps/${id}/dom`;
}

export function runTraceUrl(runId: string): string {
  return `${config.apiBaseUrl}/runs/${runId}/trace`;
}

export function runDownloadUrl(runId: string, fileId: string): string {
  return `${config.apiBaseUrl}/runs/${runId}/downloads/${fileId}`;
}
