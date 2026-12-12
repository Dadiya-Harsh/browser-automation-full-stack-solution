import { FileText, Pencil, RotateCw, Trash2 } from "lucide-react";

import type { DocumentSummary } from "../../api/types";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { PaginationBar } from "../../components/PaginationBar";
import { StatusBadge } from "../../components/StatusBadge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "../../components/Table";
import { formatTimestamp } from "../../lib/formatters";

function getFileExtensionLabel(filename: string): string {
  const parts = filename.split(".");
  const ext = parts.length > 1 ? parts[parts.length - 1] : undefined;
  return ext ? ext.toUpperCase() : "FILE";
}

function getResultDescription(doc: DocumentSummary): { text: string; isError: boolean } {
  if (doc.status === "failed") {
    return { text: doc.error ?? "Extraction failed.", isError: true };
  }
  if (doc.status === "processing") {
    return { text: "Extracting fields...", isError: false };
  }
  if (doc.status === "uploaded") {
    return { text: "Queued for extraction", isError: false };
  }
  if (doc.profile_type_hint) {
    return { text: `Ready · ${doc.profile_type_hint}`, isError: false };
  }
  return { text: "Ready to review", isError: false };
}

export type DocumentsTableProps = {
  documents: DocumentSummary[];
  page: number;
  pageSize: number;
  total: number;
  retryingId: string | null;
  isRetryPending: boolean;
  onPageChange: (nextPage: number) => void;
  onReview: (documentId: string) => void;
  onRetry: (doc: DocumentSummary) => void;
  onDelete: (doc: DocumentSummary) => void;
};

export function DocumentsTable({
  documents,
  page,
  pageSize,
  total,
  retryingId,
  isRetryPending,
  onPageChange,
  onReview,
  onRetry,
  onDelete,
}: DocumentsTableProps) {
  return (
    <Card className="overflow-hidden">
      <Table>
        <TableHead>
          <tr>
            <TableHeaderCell>Name</TableHeaderCell>
            <TableHeaderCell>Type</TableHeaderCell>
            <TableHeaderCell>Uploaded</TableHeaderCell>
            <TableHeaderCell>Extraction</TableHeaderCell>
            <TableHeaderCell>Result</TableHeaderCell>
            <TableHeaderCell className="text-right">Actions</TableHeaderCell>
          </tr>
        </TableHead>
        <TableBody>
          {documents.map((doc) => {
            const result = getResultDescription(doc);
            const isRetryingThis = isRetryPending && retryingId === doc.id;
            return (
              <TableRow key={doc.id}>
                <TableCell className="font-medium text-fg">
                  <div className="flex items-center gap-2">
                    <FileText className="h-4 w-4 shrink-0 text-fg-subtle" aria-hidden="true" />
                    <span className="max-w-[260px] truncate">{doc.filename}</span>
                  </div>
                </TableCell>
                <TableCell>
                  <span className="inline-flex rounded border border-border bg-subtle px-1.5 py-0.5 font-mono text-xs text-fg-muted">
                    {getFileExtensionLabel(doc.filename)}
                  </span>
                </TableCell>
                <TableCell className="whitespace-nowrap text-sm text-fg-muted">
                  {formatTimestamp(doc.created_at)}
                </TableCell>
                <TableCell>
                  <StatusBadge status={doc.status} />
                </TableCell>
                <TableCell>
                  <span className={result.isError ? "text-sm text-failed" : "text-sm text-fg-muted"}>
                    {result.text}
                  </span>
                </TableCell>
                <TableCell>
                  <div className="flex items-center justify-end gap-1.5">
                    {doc.status === "done" ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        leftIcon={<Pencil className="h-3.5 w-3.5" aria-hidden="true" />}
                        onClick={() => onReview(doc.id)}
                      >
                        Review
                      </Button>
                    ) : null}
                    {doc.status === "failed" ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        leftIcon={<RotateCw className="h-3.5 w-3.5" aria-hidden="true" />}
                        loading={isRetryingThis}
                        disabled={isRetryPending}
                        onClick={() => onRetry(doc)}
                      >
                        Retry
                      </Button>
                    ) : null}
                    <button
                      type="button"
                      aria-label={`Delete ${doc.filename}`}
                      onClick={() => onDelete(doc)}
                      className="rounded p-1.5 text-fg-subtle hover:bg-subtle hover:text-failed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      <PaginationBar page={page} pageSize={pageSize} total={total} onPageChange={onPageChange} />
    </Card>
  );
}
