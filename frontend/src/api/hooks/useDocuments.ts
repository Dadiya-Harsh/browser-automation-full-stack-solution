import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { ApiError, apiRequest, buildQuery } from "../client";
import { queryKeys } from "../queryKeys";
import type {
  DocStatus,
  DocumentAccepted,
  DocumentRead,
  DocumentSummary,
  ExtractAccepted,
  PageResponse,
  ProfileType,
} from "../types";

const DOCUMENT_POLL_MS = 2000;

function isPendingStatus(status: DocStatus): boolean {
  return status === "uploaded" || status === "processing";
}

export type UseDocumentsParams = {
  page?: number;
  page_size?: number;
  status?: DocStatus;
  q?: string;
  enabled?: boolean;
};

export function useDocuments({
  page = 1,
  page_size = 20,
  status,
  q,
  enabled = true,
}: UseDocumentsParams = {}) {
  const params = { page, page_size, status, q: q || undefined };
  return useQuery<PageResponse<DocumentSummary>, ApiError>({
    queryKey: queryKeys.documents.list(params),
    queryFn: () => apiRequest<PageResponse<DocumentSummary>>(`/documents${buildQuery(params)}`),
    enabled,
    refetchInterval: (query) => {
      const items = query.state.data?.items;
      if (!items) {
        return false;
      }
      return items.some((doc) => isPendingStatus(doc.status)) ? DOCUMENT_POLL_MS : false;
    },
  });
}

export function useDocument(id: string | null) {
  return useQuery<DocumentRead, ApiError>({
    queryKey: queryKeys.documents.detail(id ?? ""),
    queryFn: () => apiRequest<DocumentRead>(`/documents/${id}`),
    enabled: Boolean(id),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status && isPendingStatus(status) ? DOCUMENT_POLL_MS : false;
    },
  });
}

export type UploadDocumentInput = {
  file: File;
  profileTypeHint?: ProfileType | null;
};

export function useUploadDocument() {
  const queryClient = useQueryClient();
  return useMutation<DocumentAccepted, ApiError, UploadDocumentInput>({
    mutationFn: ({ file, profileTypeHint }) => {
      const formData = new FormData();
      formData.append("file", file);
      if (profileTypeHint) {
        formData.append("profile_type_hint", profileTypeHint);
      }
      return apiRequest<DocumentAccepted>("/documents", {
        method: "POST",
        body: formData,
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.documents.all });
    },
  });
}

export type ExtractDocumentInput = {
  id: string;
  profileTypeHint?: ProfileType | null;
};

export function useExtractDocument() {
  const queryClient = useQueryClient();
  return useMutation<ExtractAccepted, ApiError, ExtractDocumentInput>({
    mutationFn: ({ id, profileTypeHint }) =>
      apiRequest<ExtractAccepted>(`/documents/${id}/extract`, {
        method: "POST",
        body: profileTypeHint !== undefined ? { profile_type_hint: profileTypeHint } : {},
      }),
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.documents.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.documents.detail(variables.id) });
    },
  });
}

export type DeleteDocumentInput = {
  id: string;
  force?: boolean;
};

export function useDeleteDocument() {
  const queryClient = useQueryClient();
  return useMutation<void, ApiError, DeleteDocumentInput>({
    mutationFn: ({ id, force }) =>
      apiRequest<void>(`/documents/${id}${buildQuery({ force: force ? true : undefined })}`, {
        method: "DELETE",
      }),
    onSuccess: (_data, variables) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.documents.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.documents.detail(variables.id) });
    },
  });
}
