import { ExternalLink, FileText } from "lucide-react";

import type { DocumentRead } from "../../api/types";
import { Card } from "../../components/Card";
import { config } from "../../config";
import { formatBytes } from "../../lib/formatters";

export type DocumentPreviewCardProps = {
  document: DocumentRead;
};

export function DocumentPreviewCard({ document }: DocumentPreviewCardProps) {
  const fileUrl = `${config.apiBaseUrl}/documents/${document.id}/file`;
  const isPdf = document.mime_type === "application/pdf";

  return (
    <Card className="flex flex-col overflow-hidden lg:col-span-6">
      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <FileText className="h-4 w-4 shrink-0 text-fg-subtle" aria-hidden="true" />
          <span className="truncate text-sm font-medium text-fg">{document.filename}</span>
        </div>
        <a
          href={fileUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-accent-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <span>Open original</span>
          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        </a>
      </div>

      <div className="flex-1 bg-subtle p-4">
        {isPdf ? (
          <iframe
            src={fileUrl}
            title={`Preview of ${document.filename}`}
            className="h-[580px] w-full rounded border border-border bg-panel"
          />
        ) : (
          <div className="flex h-full min-h-[320px] flex-col items-center justify-center rounded border border-border bg-panel p-6 text-center">
            <FileText className="mb-3 h-8 w-8 text-fg-subtle" aria-hidden="true" />
            <p className="text-sm font-medium text-fg">{document.filename}</p>
            <p className="mt-1 text-xs text-fg-muted">
              {document.mime_type} · {formatBytes(document.size_bytes)}
            </p>
            <a
              href={fileUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-4 inline-flex items-center gap-1.5 rounded border border-border bg-subtle px-3 py-1.5 text-sm font-medium text-fg hover:border-border-strong"
            >
              <span>Download original file</span>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>
        )}
      </div>
    </Card>
  );
}
