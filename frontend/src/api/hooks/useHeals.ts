import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { ApiError, apiRequest, buildQuery } from "../client";
import { queryKeys } from "../queryKeys";
import type { HealDetail, HealKind, HealRead, PageResponse } from "../types";

export type UseHealsParams = {
  page?: number;
  page_size?: number;
  workflow_id?: string;
  kind?: HealKind;
  verified?: boolean;
};

export function useHeals({ page = 1, page_size = 20, workflow_id, kind, verified }: UseHealsParams = {}) {
  const params = { page, page_size, workflow_id, kind, verified };
  return useQuery<PageResponse<HealRead>, ApiError>({
    queryKey: queryKeys.heals.list(params),
    queryFn: () => apiRequest<PageResponse<HealRead>>(`/heals${buildQuery(params)}`),
    placeholderData: keepPreviousData,
  });
}

export function useHealDetail(id: string | null) {
  return useQuery<HealDetail, ApiError>({
    queryKey: queryKeys.heals.detail(id ?? ""),
    queryFn: () => apiRequest<HealDetail>(`/heals/${id}`),
    enabled: id !== null,
  });
}

export function useRollbackHeal() {
  const queryClient = useQueryClient();
  return useMutation<HealRead, ApiError, string>({
    mutationFn: (id) => apiRequest<HealRead>(`/heals/${id}/rollback`, { method: "POST" }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.heals.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.runs.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.runSteps.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.workflows.all });
    },
  });
}
