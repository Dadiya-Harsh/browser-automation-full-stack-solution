import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { ApiError, apiRequest, buildQuery } from "../client";
import { queryKeys } from "../queryKeys";
import type {
  PageResponse,
  WorkflowCreate,
  WorkflowDetail,
  WorkflowRead,
  WorkflowRunRequest,
  WorkflowRunResponse,
  WorkflowStepInput,
  WorkflowStepsSaveResponse,
  WorkflowUpdate,
} from "../types";

export type UseWorkflowsParams = {
  page?: number;
  page_size?: number;
  q?: string;
  is_active?: boolean;
  enabled?: boolean;
};

export function useWorkflows({
  page = 1,
  page_size = 20,
  q,
  is_active,
  enabled = true,
}: UseWorkflowsParams = {}) {
  const params = { page, page_size, q: q || undefined, is_active };
  return useQuery<PageResponse<WorkflowRead>, ApiError>({
    queryKey: queryKeys.workflows.list(params),
    queryFn: () => apiRequest<PageResponse<WorkflowRead>>(`/workflows${buildQuery(params)}`),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useWorkflow(id: string | undefined, enabled = true) {
  return useQuery<WorkflowDetail, ApiError>({
    queryKey: queryKeys.workflows.detail(id ?? ""),
    queryFn: () => apiRequest<WorkflowDetail>(`/workflows/${id}`),
    enabled: Boolean(id) && enabled,
  });
}

export function useCreateWorkflow() {
  const queryClient = useQueryClient();
  return useMutation<WorkflowDetail, ApiError, WorkflowCreate>({
    mutationFn: (payload) =>
      apiRequest<WorkflowDetail>("/workflows", {
        method: "POST",
        body: payload,
      }),
    onSuccess: (created) => {
      queryClient.setQueryData(queryKeys.workflows.detail(created.id), created);
      void queryClient.invalidateQueries({ queryKey: queryKeys.workflows.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.overview });
    },
  });
}

export function useUpdateWorkflow() {
  const queryClient = useQueryClient();
  return useMutation<WorkflowRead, ApiError, { id: string; data: WorkflowUpdate }>({
    mutationFn: ({ id, data }) =>
      apiRequest<WorkflowRead>(`/workflows/${id}`, {
        method: "PATCH",
        body: data,
      }),
    onSuccess: (_updated, variables) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.workflows.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.workflows.detail(variables.id) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.overview });
    },
  });
}

export function useDeleteWorkflow() {
  const queryClient = useQueryClient();
  return useMutation<void, ApiError, string>({
    mutationFn: (id) =>
      apiRequest<void>(`/workflows/${id}`, {
        method: "DELETE",
      }),
    onSuccess: (_result, id) => {
      queryClient.removeQueries({ queryKey: queryKeys.workflows.detail(id) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.workflows.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.overview });
    },
  });
}

export function useSaveWorkflowSteps() {
  const queryClient = useQueryClient();
  return useMutation<
    WorkflowStepsSaveResponse,
    ApiError,
    { id: string; steps: WorkflowStepInput[] }
  >({
    mutationFn: ({ id, steps }) =>
      apiRequest<WorkflowStepsSaveResponse>(`/workflows/${id}/steps`, {
        method: "PUT",
        body: { steps },
      }),
    onSuccess: (_result, variables) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.workflows.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.workflows.detail(variables.id) });
    },
  });
}

export function useDuplicateWorkflow() {
  const queryClient = useQueryClient();
  return useMutation<WorkflowDetail, ApiError, { id: string; name?: string }>({
    mutationFn: ({ id, name }) =>
      apiRequest<WorkflowDetail>(`/workflows/${id}/duplicate`, {
        method: "POST",
        body: name ? { name } : undefined,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.workflows.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.overview });
    },
  });
}

export function useRunWorkflow() {
  const queryClient = useQueryClient();
  return useMutation<WorkflowRunResponse, ApiError, { id: string; data?: WorkflowRunRequest }>({
    mutationFn: ({ id, data }) =>
      apiRequest<WorkflowRunResponse>(`/workflows/${id}/run`, {
        method: "POST",
        body: data,
      }),
    onSuccess: (_result, variables) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.runs.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.workflows.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.workflows.detail(variables.id) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.overview });
    },
  });
}

export function useResetBreaker() {
  const queryClient = useQueryClient();
  return useMutation<WorkflowRead, ApiError, string>({
    mutationFn: (id) =>
      apiRequest<WorkflowRead>(`/workflows/${id}/reset-breaker`, {
        method: "POST",
      }),
    onSuccess: (_result, id) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.workflows.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.workflows.detail(id) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.overview });
    },
  });
}

const FILTER_OPTIONS_PAGE_SIZE = 100;

export function useWorkflowFilterOptions() {
  return useWorkflows({ page: 1, page_size: FILTER_OPTIONS_PAGE_SIZE });
}
