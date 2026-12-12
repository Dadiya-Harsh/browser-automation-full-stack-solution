import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { ApiError, apiRequest } from "../client";
import { queryKeys } from "../queryKeys";
import type {
  ChangePasswordRequest,
  LoginRequest,
  LoginResponse,
  UserRead,
} from "../types";

export function useCurrentUser() {
  return useQuery<UserRead | null, ApiError>({
    queryKey: queryKeys.auth.me,
    queryFn: async () => {
      try {
        return await apiRequest<UserRead>("/auth/me");
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          return null;
        }
        throw error;
      }
    },
    retry: false,
    staleTime: 60_000,
  });
}

export function useLogin() {
  const queryClient = useQueryClient();
  return useMutation<LoginResponse, ApiError, LoginRequest>({
    mutationFn: (payload) =>
      apiRequest<LoginResponse>("/auth/login", {
        method: "POST",
        body: payload,
      }),
    onSuccess: (data) => {
      queryClient.setQueryData(queryKeys.auth.me, data.user);
    },
  });
}

export function useLogout() {
  const queryClient = useQueryClient();
  return useMutation<void, ApiError, void>({
    mutationFn: () =>
      apiRequest<void>("/auth/logout", {
        method: "POST",
      }),
    onSuccess: () => {
      queryClient.clear();
      queryClient.setQueryData(queryKeys.auth.me, null);
    },
  });
}

export function useChangePassword() {
  return useMutation<void, ApiError, ChangePasswordRequest>({
    mutationFn: (payload) =>
      apiRequest<void>("/auth/change-password", {
        method: "POST",
        body: payload,
      }),
  });
}
