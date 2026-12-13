import { Download } from "lucide-react";

import { useDownloadExtensionPackage } from "../../api/hooks/useExtensionStatus";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { useToast } from "../../context/ToastContext";
import { downloadBlob } from "../../lib/downloadBlob";
import { EXTENSION_ZIP_FILENAME } from "./extensionConstants";

const INSTALL_STEPS = [
  {
    title: "Open extensions page",
    body: "Unzip the file, then go to chrome://extensions",
  },
  {
    title: "Turn on Developer mode",
    body: "Switch in the top-right corner of that page.",
  },
  {
    title: "Click Load unpacked",
    body: "Pick the unzipped folder. The icon appears in your toolbar.",
  },
];

export function InstallCard() {
  const { addToast } = useToast();
  const download = useDownloadExtensionPackage();

  function handleDownload() {
    download.mutate(undefined, {
      onSuccess: (blob) => downloadBlob(blob, EXTENSION_ZIP_FILENAME),
      onError: (error) =>
        addToast({
          variant: "error",
          title: "Couldn't download the extension",
          description:
            error.status === 404
              ? "This build has no extension package. Build the extension and rebuild the backend image."
              : error.message,
        }),
    });
  }

  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-fg">Install the Chrome extension</h2>
          <p className="mt-1 text-sm text-fg-muted">
            Fills forms in your own browser from saved profiles.
          </p>
        </div>
        <Button
          variant="primary"
          leftIcon={<Download className="h-3.5 w-3.5" aria-hidden="true" />}
          loading={download.isPending}
          onClick={handleDownload}
        >
          Download extension (.zip)
        </Button>
      </div>
      <ol className="mt-4 grid gap-4 sm:grid-cols-3">
        {INSTALL_STEPS.map((step, index) => (
          <li key={step.title} className="flex gap-3">
            <span
              aria-hidden="true"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border text-xs font-medium text-fg-muted"
            >
              {index + 1}
            </span>
            <div>
              <p className="text-sm font-medium text-fg">{step.title}</p>
              <p className="mt-0.5 text-sm text-fg-muted">{step.body}</p>
            </div>
          </li>
        ))}
      </ol>
    </Card>
  );
}
