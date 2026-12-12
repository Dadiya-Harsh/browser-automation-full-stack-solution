import { useState } from "react";
import { FileText, Search } from "lucide-react";

import {
  useDeleteDocument,
  useDocuments,
  useExtractDocument,
} from "../../api/hooks/useDocuments";
import type { DocumentSummary } from "../../api/types";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { ConfirmDeleteModal } from "../../components/ConfirmDeleteModal";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { Skeleton } from "../../components/Skeleton";
import { useToast } from "../../context/ToastContext";
import { useDeleteWithForce } from "../../lib/useDeleteWithForce";
import { DocumentDropzone } from "./DocumentDropzone";
import { DocumentsTable } from "./DocumentsTable";
import { PAGE_SIZE } from "./profileConstants";

export type DocumentsTabProps = {
  highlightUpload?: boolean;
  onReview: (documentId: string) => void;
};

export function DocumentsTab({ highlightUpload = false, onReview }: DocumentsTabProps) {
  const { addToast } = useToast();
  const [searchQuery, setSearchQuery] = useState("");
  const [page, setPage] = useState(1);

  const trimmedQuery = searchQuery.trim();
  const documentsQuery = useDocuments({
    page,
    page_size: PAGE_SIZE,
    q: trimmedQuery || undefined,
  });
  const extractMutation = useExtractDocument();
  const deleteMutation = useDeleteDocument();

  const documents = documentsQuery.data?.items ?? [];
  const totalCount = documentsQuery.data?.total ?? 0;

  const {
    deleteTarget,
    conflictMessage,
    openDeleteConfirm,
    closeDeleteConfirm,
    handleDelete,
  } = useDeleteWithForce<DocumentSummary>({
    mutateAsync: deleteMutation.mutateAsync,
    isPending: deleteMutation.isPending,
    resourceLabel: "Document",
    getItemName: (doc) => doc.filename,
    onDeleted: () => {
      if (documents.length === 1 && page > 1) {
        setPage((prev) => Math.max(1, prev - 1));
      }
    },
  });

  function handleSearchChange(nextValue: string) {
    setSearchQuery(nextValue);
    setPage(1);
  }

  async function handleRetryExtraction(doc: DocumentSummary) {
    if (extractMutation.isPending) {
      return;
    }
    try {
      await extractMutation.mutateAsync({ id: doc.id });
      addToast({
        variant: "success",
        title: "Extraction restarted",
        description: `Re-extracting fields from ${doc.filename}.`,
      });
    } catch (error) {
      addToast({
        variant: "error",
        title: "Couldn't retry extraction",
        description: error instanceof Error ? error.message : "Please try again.",
      });
    }
  }

  return (
    <div className="space-y-6">
      <DocumentDropzone highlightUpload={highlightUpload} />

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-baseline gap-2">
            <h2 className="text-base font-semibold text-fg">Uploaded files</h2>
            {documentsQuery.data ? (
              <span className="text-xs text-fg-subtle">
                {totalCount} {totalCount === 1 ? "file" : "files"}
              </span>
            ) : null}
          </div>

          <div className="relative w-full sm:w-64">
            <Search
              className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-fg-subtle"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => handleSearchChange(event.target.value)}
              placeholder="Search documents"
              aria-label="Search documents"
              className="h-9 w-full rounded border border-border bg-panel pl-9 pr-3 text-sm text-fg placeholder:text-fg-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent"
            />
          </div>
        </div>

        {documentsQuery.isLoading ? (
          <Card className="p-4">
            <div className="space-y-3">
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-11 w-full" />
              <Skeleton className="h-11 w-full" />
              <Skeleton className="h-11 w-full" />
            </div>
          </Card>
        ) : documentsQuery.isError ? (
          <ErrorState
            title="Couldn't load documents"
            message={documentsQuery.error.message}
            code={documentsQuery.error.code}
            onRetry={() => void documentsQuery.refetch()}
          />
        ) : documents.length === 0 ? (
          <EmptyState
            icon={<FileText className="h-5 w-5" aria-hidden="true" />}
            title={trimmedQuery ? "No matching documents" : "No documents uploaded yet"}
            description={
              trimmedQuery
                ? `No files matched "${trimmedQuery}". Try a different filename.`
                : "Upload a resume, vendor form, or invoice above to extract structured profile fields."
            }
            actions={
              trimmedQuery ? (
                <Button variant="secondary" size="sm" onClick={() => handleSearchChange("")}>
                  Clear search
                </Button>
              ) : undefined
            }
          />
        ) : (
          <DocumentsTable
            documents={documents}
            page={page}
            pageSize={PAGE_SIZE}
            total={totalCount}
            retryingId={extractMutation.variables?.id ?? null}
            isRetryPending={extractMutation.isPending}
            onPageChange={setPage}
            onReview={onReview}
            onRetry={(doc) => void handleRetryExtraction(doc)}
            onDelete={openDeleteConfirm}
          />
        )}
      </div>

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        onClose={closeDeleteConfirm}
        title="Delete document?"
        description={
          deleteTarget ? `Remove "${deleteTarget.filename}" from uploaded documents.` : ""
        }
        conflictMessage={conflictMessage}
        onConfirm={() => void handleDelete(false)}
        onConfirmForce={() => void handleDelete(true)}
        isPending={deleteMutation.isPending}
      />
    </div>
  );
}
