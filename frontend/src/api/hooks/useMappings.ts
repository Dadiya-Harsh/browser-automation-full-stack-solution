import { useQuery } from "@tanstack/react-query";

import { ApiError, apiRequest, buildQuery } from "../client";
import { queryKeys } from "../queryKeys";
import type { MappingLogDetail, MappingLogSummary, PageResponse } from "../types";

export type UseMappingsParams = {
  page?: number;
  page_size?: number;
  q?: string;
};

export function useMappings({ page = 1, page_size = 10, q }: UseMappingsParams = {}) {
  const params = { page, page_size, q: q || undefined };
  return useQuery<PageResponse<MappingLogSummary>, ApiError>({
    queryKey: queryKeys.mappings.list(params),
    queryFn: () => apiRequest<PageResponse<MappingLogSummary>>(`/mappings${buildQuery(params)}`),
  });
}

export function useMapping(id: string | null) {
  return useQuery<MappingLogDetail, ApiError>({
    queryKey: queryKeys.mappings.detail(id ?? ""),
    queryFn: () => apiRequest<MappingLogDetail>(`/mappings/${id ?? ""}`),
    enabled: id !== null,
  });
}
