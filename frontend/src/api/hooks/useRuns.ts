import { useQuery } from "@tanstack/react-query";

import { ApiError, apiRequest, buildQuery } from "../client";
import { queryKeys } from "../queryKeys";
import type { PageResponse, RunRead, RunTrigger } from "../types";

export type UseRunsParams = {
  page?: number;
  page_size?: number;
  status?: string;
  workflow_id?: string;
  trigger?: RunTrigger;
  q?: string;
  enabled?: boolean;
};

export function useRuns({
  page = 1,
  page_size = 20,
  status,
  workflow_id,
  trigger,
  q,
  enabled = true,
}: UseRunsParams = {}) {
  const params = { page, page_size, status, workflow_id, trigger, q: q || undefined };
  return useQuery<PageResponse<RunRead>, ApiError>({
    queryKey: queryKeys.runs.list(params),
    queryFn: () => apiRequest<PageResponse<RunRead>>(`/runs${buildQuery(params)}`),
    enabled,
  });
}
