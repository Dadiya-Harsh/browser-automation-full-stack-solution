import { useQuery } from "@tanstack/react-query";

import { ApiError, apiRequest } from "../client";
import { queryKeys } from "../queryKeys";
import type { HealthRead } from "../types";

const HEALTH_POLL_MS = 30_000;

export function useHealth() {
  return useQuery<HealthRead, ApiError>({
    queryKey: queryKeys.health,
    queryFn: () => apiRequest<HealthRead>("/health"),
    refetchInterval: HEALTH_POLL_MS,
    staleTime: 15_000,
  });
}
