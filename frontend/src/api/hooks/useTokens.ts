import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { ApiError, apiRequest } from "../client";
import { queryKeys } from "../queryKeys";
import type { TokenCreateRequest, TokenCreated, TokenListResponse } from "../types";

export function useTokens() {
  return useQuery<TokenListResponse, ApiError>({
    queryKey: queryKeys.tokens.all,
    queryFn: () => apiRequest<TokenListResponse>("/tokens"),
  });
}

/**
 * The response carries the one-time plain token. gcTime 0 drops it from the mutation cache as
 * soon as the caller reads it and calls reset(); it is never written to the query cache.
 */
export function useCreateToken() {
  const queryClient = useQueryClient();
  return useMutation<TokenCreated, ApiError, TokenCreateRequest>({
    mutationFn: (payload) => apiRequest<TokenCreated>("/tokens", { method: "POST", body: payload }),
    gcTime: 0,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.tokens.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.extension.status });
    },
  });
}

export function useRevokeToken() {
  const queryClient = useQueryClient();
  return useMutation<void, ApiError, string>({
    mutationFn: (id) => apiRequest<void>(`/tokens/${id}`, { method: "DELETE" }),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.tokens.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.extension.status });
    },
  });
}
