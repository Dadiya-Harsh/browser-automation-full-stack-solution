import { useQuery } from "@tanstack/react-query";

import { ApiError, apiRequest, buildQuery } from "../client";
import { queryKeys } from "../queryKeys";
import type { CredentialRead, PageResponse, ProfileRead } from "../types";

const OPTIONS_PAGE_PARAMS = { page: 1, page_size: 100 };

export function useWorkflowOptions() {
  const profilesQuery = useQuery<PageResponse<ProfileRead>, ApiError>({
    queryKey: queryKeys.profiles.list(OPTIONS_PAGE_PARAMS),
    queryFn: () =>
      apiRequest<PageResponse<ProfileRead>>(`/profiles${buildQuery(OPTIONS_PAGE_PARAMS)}`),
  });

  const credentialsQuery = useQuery<PageResponse<CredentialRead>, ApiError>({
    queryKey: queryKeys.credentials.list(OPTIONS_PAGE_PARAMS),
    queryFn: () =>
      apiRequest<PageResponse<CredentialRead>>(`/credentials${buildQuery(OPTIONS_PAGE_PARAMS)}`),
  });

  return {
    profiles: profilesQuery.data?.items ?? [],
    credentials: credentialsQuery.data?.items ?? [],
    isLoading: profilesQuery.isLoading || credentialsQuery.isLoading,
    isError: profilesQuery.isError || credentialsQuery.isError,
    error: profilesQuery.error ?? credentialsQuery.error ?? null,
    refetch: () => Promise.all([profilesQuery.refetch(), credentialsQuery.refetch()]),
  };
}
