import { Download } from "lucide-react";

import { runDownloadUrl } from "../../api/hooks/useRunSteps";
import { useRunDownloads } from "../../api/hooks/useRuns";
import { Card } from "../../components/Card";
import { formatBytes } from "../../lib/formatters";

export type RunDownloadsCardProps = {
  runId: string;
  enabled: boolean;
};

export function RunDownloadsCard({ runId, enabled }: RunDownloadsCardProps) {
  const downloadsQuery = useRunDownloads(enabled ? runId : undefined);
  const items = downloadsQuery.data?.items ?? [];
  if (items.length === 0) {
    return null;
  }
  return (
    <Card className="p-4">
      <h3 className="text-sm font-semibold text-fg">Downloads</h3>
      <ul className="mt-2 divide-y divide-border">
        {items.map((file) => (
          <li key={file.id} className="flex items-center justify-between gap-3 py-2 text-sm">
            <span className="font-mono text-fg">{file.filename}</span>
            <span className="flex items-center gap-3 text-fg-muted">
              {formatBytes(file.size_bytes)}
              <a
                href={runDownloadUrl(runId, file.id)}
                download
                aria-label={`Download ${file.filename}`}
                className="rounded p-1 hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
              </a>
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
