import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { ApiError, apiRequest } from "../client";
import { queryKeys } from "../queryKeys";
import type { SettingsPatch, SettingsRead } from "../types";

export function useSettings() {
  return useQuery<SettingsRead, ApiError>({
    queryKey: queryKeys.settings,
    queryFn: () => apiRequest<SettingsRead>("/settings"),
  });
}

export function useUpdateSettings() {
  const queryClient = useQueryClient();
  return useMutation<SettingsRead, ApiError, SettingsPatch>({
    mutationFn: (patch) => apiRequest<SettingsRead>("/settings", { method: "PATCH", body: patch }),
    onSuccess: (data) => {
      queryClient.setQueryData(queryKeys.settings, data);
    },
  });
}
