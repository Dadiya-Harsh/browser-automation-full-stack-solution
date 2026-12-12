import { useMutation } from "@tanstack/react-query";

import { ApiError, apiRequest } from "../client";
import type { ConnectApproveRequest, ConnectApproveResponse } from "../types";

export function useConnectExtension() {
  return useMutation<ConnectApproveResponse, ApiError, ConnectApproveRequest>({
    mutationFn: (payload) =>
      apiRequest<ConnectApproveResponse>("/extension/connect/approve", {
        method: "POST",
        body: payload,
      }),
  });
}
