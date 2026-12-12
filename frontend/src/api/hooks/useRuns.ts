import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { ApiError, apiRequest, buildQuery } from "../client";
import { queryKeys } from "../queryKeys";
import type {
  LiveTicket,
  PageResponse,
  RunDetail,
  RunDownload,
  RunRead,
  RunResumeRequest,
  RunStatus,
  RunTrigger,
} from "../types";

export const RUN_POLL_INTERVAL_MS = 2000;
const ACTIVE_RUN_STATUSES: readonly RunStatus[] = ["queued", "running", "paused"];

export type UseRunsParams = {
  page?: number;
  page_size?: number;
  status?: string;
  workflow_id?: string;
  trigger?: RunTrigger;
  q?: string;
  enabled?: boolean;
};

export function useRuns({
  page = 1,
  page_size = 20,
  status,
  workflow_id,
  trigger,
  q,
  enabled = true,
}: UseRunsParams = {}) {
  const params = { page, page_size, status, workflow_id, trigger, q: q || undefined };
  return useQuery<PageResponse<RunRead>, ApiError>({
    queryKey: queryKeys.runs.list(params),
    queryFn: () => apiRequest<PageResponse<RunRead>>(`/runs${buildQuery(params)}`),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function isActiveRunStatus(status: RunStatus | undefined): boolean {
  return status !== undefined && ACTIVE_RUN_STATUSES.includes(status);
}

export function useRunDetail(id: string | undefined) {
  return useQuery<RunDetail, ApiError>({
    queryKey: queryKeys.runs.detail(id ?? ""),
    queryFn: () => apiRequest<RunDetail>(`/runs/${id}`),
    enabled: Boolean(id),
    refetchInterval: (query) =>
      isActiveRunStatus(query.state.data?.status) ? RUN_POLL_INTERVAL_MS : false,
  });
}

export function useRunDownloads(id: string | undefined) {
  return useQuery<{ items: RunDownload[] }, ApiError>({
    queryKey: queryKeys.runs.downloads(id ?? ""),
    queryFn: () => apiRequest<{ items: RunDownload[] }>(`/runs/${id}/downloads`),
    enabled: Boolean(id),
  });
}

export const HTTP_CONFLICT = 409;
// Refresh this long before expires_at so the iframe never holds an expired ticket.
export const LIVE_TICKET_REFRESH_MARGIN_MS = 30_000;
const LIVE_TICKET_MIN_REFRESH_MS = 1000;
// Keeps the delay inside the 32-bit setTimeout range; an overflowing delay fires immediately.
const LIVE_TICKET_MAX_REFRESH_MS = 600_000;

export function liveTicketRefreshDelay(ticket: LiveTicket | undefined, now: number): number | false {
  if (!ticket) {
    return false;
  }
  const expiresAt = Date.parse(ticket.expires_at);
  if (Number.isNaN(expiresAt)) {
    return false;
  }
  const delay = expiresAt - now - LIVE_TICKET_REFRESH_MARGIN_MS;
  return Math.min(Math.max(delay, LIVE_TICKET_MIN_REFRESH_MS), LIVE_TICKET_MAX_REFRESH_MS);
}

export function useLiveTicket(id: string | undefined, enabled: boolean, takeoverActive: boolean) {
  const queryClient = useQueryClient();
  return useQuery<LiveTicket, ApiError>({
    // takeover_active is part of the key so the ticket is re-issued with view_only=false.
    queryKey: [...queryKeys.runs.live(id ?? ""), takeoverActive],
    queryFn: async () => {
      try {
        return await apiRequest<LiveTicket>(`/runs/${id}/live`);
      } catch (error) {
        if (error instanceof ApiError && error.status === HTTP_CONFLICT) {
          void queryClient.invalidateQueries({ queryKey: queryKeys.runs.detail(id ?? "") });
        }
        throw error;
      }
    },
    enabled: Boolean(id) && enabled,
    // A ticket is single-use and short-lived: never keep one in cache, and re-issue before expiry.
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchInterval: (query) => liveTicketRefreshDelay(query.state.data, Date.now()),
    retry: false,
  });
}

function useRunMutation<TVars>(
  id: string,
  request: (vars: TVars) => Promise<RunRead>,
) {
  const queryClient = useQueryClient();
  return useMutation<RunRead, ApiError, TVars>({
    mutationFn: request,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.runs.detail(id) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.runs.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.overview });
    },
    onError: (error) => {
      // The run moved on (no longer paused); reload it so the page reflects the real state.
      if (error.status === HTTP_CONFLICT) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.runs.detail(id) });
      }
    },
  });
}

export function useCancelRun(id: string) {
  return useRunMutation<void>(id, () => apiRequest<RunRead>(`/runs/${id}/cancel`, { method: "POST" }));
}

export function useTakeoverRun(id: string) {
  return useRunMutation<void>(id, () =>
    apiRequest<RunRead>(`/runs/${id}/takeover`, { method: "POST" }),
  );
}

export function useResumeRun(id: string) {
  return useRunMutation<RunResumeRequest>(id, (body) =>
    apiRequest<RunRead>(`/runs/${id}/resume`, { method: "POST", body }),
  );
}
