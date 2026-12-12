import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { ApiError, apiRequest, buildQuery } from "../client";
import { queryKeys } from "../queryKeys";
import type {
  CredentialCreate,
  CredentialRead,
  CredentialUpdate,
  PageResponse,
} from "../types";

export type UseCredentialsParams = {
  page?: number;
  page_size?: number;
  enabled?: boolean;
};

export function useCredentials({
  page = 1,
  page_size = 20,
  enabled = true,
}: UseCredentialsParams = {}) {
  const params = { page, page_size };
  return useQuery<PageResponse<CredentialRead>, ApiError>({
    queryKey: queryKeys.credentials.list(params),
    queryFn: () => apiRequest<PageResponse<CredentialRead>>(`/credentials${buildQuery(params)}`),
    enabled,
  });
}

export function useCreateCredential() {
  const queryClient = useQueryClient();
  return useMutation<CredentialRead, ApiError, CredentialCreate>({
    mutationFn: (payload) =>
      apiRequest<CredentialRead>("/credentials", {
        method: "POST",
        body: payload,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.credentials.all });
    },
  });
}

export type UpdateCredentialInput = {
  id: string;
  data: CredentialUpdate;
};

export function useUpdateCredential() {
  const queryClient = useQueryClient();
  return useMutation<CredentialRead, ApiError, UpdateCredentialInput>({
    mutationFn: ({ id, data }) =>
      apiRequest<CredentialRead>(`/credentials/${id}`, {
        method: "PATCH",
        body: data,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.credentials.all });
    },
  });
}

export type DeleteCredentialInput = {
  id: string;
  force?: boolean;
};

export function useDeleteCredential() {
  const queryClient = useQueryClient();
  return useMutation<void, ApiError, DeleteCredentialInput>({
    mutationFn: ({ id, force }) =>
      apiRequest<void>(`/credentials/${id}${buildQuery({ force: force ? true : undefined })}`, {
        method: "DELETE",
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.credentials.all });
    },
  });
}
