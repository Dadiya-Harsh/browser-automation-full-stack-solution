import { useMutation, useQuery } from "@tanstack/react-query";

import { ApiError, apiDownload, apiRequest } from "../client";
import { queryKeys } from "../queryKeys";
import type { ExtensionStatusRead } from "../types";

const STATUS_POLL_MS = 30_000;

export function useExtensionStatus() {
  return useQuery<ExtensionStatusRead, ApiError>({
    queryKey: queryKeys.extension.status,
    queryFn: () => apiRequest<ExtensionStatusRead>("/extension/status"),
    refetchInterval: STATUS_POLL_MS,
    staleTime: 15_000,
  });
}

export function useDownloadExtensionPackage() {
  return useMutation<Blob, ApiError, void>({
    mutationFn: () => apiDownload("/extension/package"),
  });
}
