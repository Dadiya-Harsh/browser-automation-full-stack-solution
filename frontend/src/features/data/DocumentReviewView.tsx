import { ArrowLeft, Loader2 } from "lucide-react";

import { useDocument, useExtractDocument } from "../../api/hooks/useDocuments";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { ErrorState } from "../../components/ErrorState";
import { Skeleton } from "../../components/Skeleton";
import { StatusBadge } from "../../components/StatusBadge";
import { useToast } from "../../context/ToastContext";
import { DocumentReviewEditor } from "./DocumentReviewEditor";

export type DocumentReviewViewProps = {
  documentId: string;
  onBack: () => void;
  onSaved: () => void;
};

export function DocumentReviewView({
  documentId,
  onBack,
  onSaved,
}: DocumentReviewViewProps) {
  const { addToast } = useToast();
  const docQuery = useDocument(documentId);
  const extractMutation = useExtractDocument();

  async function handleRetry() {
    if (extractMutation.isPending) {
      return;
    }
    try {
      await extractMutation.mutateAsync({ id: documentId });
      addToast({ variant: "success", title: "Extraction restarted" });
    } catch (error) {
      addToast({
        variant: "error",
        title: "Couldn't restart extraction",
        description: error instanceof Error ? error.message : "Please try again.",
      });
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-sm">
          <Button
            variant="ghost"
            size="sm"
            leftIcon={<ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />}
            onClick={onBack}
          >
            Documents
          </Button>
          <span className="text-fg-subtle">/</span>
          <span className="font-medium text-fg">
            {docQuery.data ? `Review: ${docQuery.data.filename}` : "Review document"}
          </span>
        </div>
      </div>

      {docQuery.isLoading ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <Card className="p-6 lg:col-span-6">
            <Skeleton className="h-[420px] w-full" />
          </Card>
          <Card className="space-y-4 p-6 lg:col-span-6">
            <Skeleton className="h-8 w-48" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </Card>
        </div>
      ) : docQuery.isError || !docQuery.data ? (
        <ErrorState
          title="Couldn't load document"
          message={docQuery.error?.message ?? "Unexpected error while loading document."}
          code={docQuery.error?.code}
          onRetry={() => void docQuery.refetch()}
        />
      ) : docQuery.data.status === "uploaded" || docQuery.data.status === "processing" ? (
        <Card className="flex flex-col items-center justify-center px-6 py-16 text-center">
          <Loader2 className="mb-3 h-6 w-6 animate-spin text-accent-text" aria-hidden="true" />
          <StatusBadge status={docQuery.data.status} />
          <h2 className="mt-3 text-base font-semibold text-fg">Extracting fields...</h2>
          <p className="mt-1 max-w-md text-sm text-fg-muted">
            Reading {docQuery.data.filename} and extracting structured fields. This page refreshes
            automatically.
          </p>
        </Card>
      ) : docQuery.data.status === "failed" ? (
        <ErrorState
          title="Extraction failed"
          message={docQuery.data.error ?? "We couldn't extract fields from this file."}
          onRetry={() => void handleRetry()}
        />
      ) : (
        <DocumentReviewEditor
          key={docQuery.data.id}
          document={docQuery.data}
          onDiscard={onBack}
          onSaved={onSaved}
        />
      )}
    </div>
  );
}
