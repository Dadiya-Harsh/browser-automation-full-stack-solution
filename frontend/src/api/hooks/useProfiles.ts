import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { ApiError, apiRequest, buildQuery } from "../client";
import { queryKeys } from "../queryKeys";
import type {
  PageResponse,
  ProfileCreate,
  ProfileRead,
  ProfileType,
  ProfileUpdate,
} from "../types";

export type UseProfilesParams = {
  page?: number;
  page_size?: number;
  type?: ProfileType;
  q?: string;
  enabled?: boolean;
};

export function useProfiles({
  page = 1,
  page_size = 20,
  type,
  q,
  enabled = true,
}: UseProfilesParams = {}) {
  const params = { page, page_size, type, q: q || undefined };
  return useQuery<PageResponse<ProfileRead>, ApiError>({
    queryKey: queryKeys.profiles.list(params),
    queryFn: () => apiRequest<PageResponse<ProfileRead>>(`/profiles${buildQuery(params)}`),
    enabled,
  });
}

export function useCreateProfile() {
  const queryClient = useQueryClient();
  return useMutation<ProfileRead, ApiError, ProfileCreate>({
    mutationFn: (payload) =>
      apiRequest<ProfileRead>("/profiles", {
        method: "POST",
        body: payload,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.profiles.all });
    },
  });
}

export type UpdateProfileInput = {
  id: string;
  data: ProfileUpdate;
};

export function useUpdateProfile() {
  const queryClient = useQueryClient();
  return useMutation<ProfileRead, ApiError, UpdateProfileInput>({
    mutationFn: ({ id, data }) =>
      apiRequest<ProfileRead>(`/profiles/${id}`, {
        method: "PATCH",
        body: data,
      }),
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.profiles.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.profiles.detail(variables.id) });
    },
  });
}

export type DeleteProfileInput = {
  id: string;
  force?: boolean;
};

export function useDeleteProfile() {
  const queryClient = useQueryClient();
  return useMutation<void, ApiError, DeleteProfileInput>({
    mutationFn: ({ id, force }) =>
      apiRequest<void>(`/profiles/${id}${buildQuery({ force: force ? true : undefined })}`, {
        method: "DELETE",
      }),
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.profiles.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.profiles.detail(variables.id) });
    },
  });
}
