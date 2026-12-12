import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { Upload } from "lucide-react";

import { useUploadDocument } from "../../api/hooks/useDocuments";
import type { ProfileType } from "../../api/types";
import { Select } from "../../components/Select";
import { useToast } from "../../context/ToastContext";
import { cn } from "../../lib/cn";
import { ACCEPTED_EXTENSIONS, MAX_FILE_MB, validateUploadFile } from "./documentValidation";
import { PROFILE_TYPE_OPTIONS } from "./profileConstants";

export type DocumentDropzoneProps = {
  highlightUpload?: boolean;
};

export function DocumentDropzone({ highlightUpload = false }: DocumentDropzoneProps) {
  const { addToast } = useToast();
  const uploadMutation = useUploadDocument();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const browseButtonRef = useRef<HTMLButtonElement>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [hintType, setHintType] = useState<ProfileType | "">("");
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (highlightUpload) {
      browseButtonRef.current?.focus();
    }
  }, [highlightUpload]);

  async function processFiles(files: FileList | null) {
    if (!files || files.length === 0 || uploadMutation.isPending) {
      return;
    }
    setValidationError(null);

    for (const file of Array.from(files)) {
      const errorMsg = validateUploadFile(file);
      if (errorMsg) {
        setValidationError(errorMsg);
        addToast({ variant: "error", title: "Upload rejected", description: errorMsg });
        continue;
      }

      try {
        await uploadMutation.mutateAsync({
          file,
          profileTypeHint: hintType || undefined,
        });
        addToast({
          variant: "success",
          title: "Document uploaded",
          description: `${file.name} queued for field extraction.`,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Upload failed.";
        setValidationError(message);
        addToast({ variant: "error", title: "Upload failed", description: message });
      }
    }
  }

  function handleInputChange(event: ChangeEvent<HTMLInputElement>) {
    void processFiles(event.target.files);
    event.target.value = "";
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    if (!uploadMutation.isPending) {
      setIsDragging(true);
    }
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) {
      return;
    }
    setIsDragging(false);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragging(false);
    if (uploadMutation.isPending) {
      return;
    }
    void processFiles(event.dataTransfer.files);
  }

  return (
    <div className="space-y-3">
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={cn(
          "flex flex-col items-center justify-center rounded-lg border border-dashed px-6 py-8 text-center transition-colors",
          isDragging || highlightUpload
            ? "border-accent bg-accent-soft"
            : "border-border-strong bg-panel hover:border-fg-subtle",
        )}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept={ACCEPTED_EXTENSIONS.join(",")}
          multiple
          disabled={uploadMutation.isPending}
          onChange={handleInputChange}
          aria-label="Upload document file"
          className="sr-only"
        />

        <div className="mb-3 flex h-9 w-9 items-center justify-center rounded-md bg-subtle text-fg-muted">
          <Upload className="h-4 w-4" aria-hidden="true" />
        </div>

        <p className="text-sm font-medium text-fg">
          Drop files here, or{" "}
          <button
            ref={browseButtonRef}
            type="button"
            disabled={uploadMutation.isPending}
            onClick={() => fileInputRef.current?.click()}
            className="font-medium text-accent-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            browse
          </button>
        </p>

        <p className="mt-1 text-xs text-fg-subtle">
          PDF, XLSX, CSV, DOCX · up to {MAX_FILE_MB} MB each · we extract fields and suggest a profile
        </p>

        <div className="mt-4 w-full max-w-[240px] text-left">
          <Select
            label="Profile type hint (optional)"
            value={hintType}
            onChange={(event) => setHintType(event.target.value as ProfileType | "")}
            disabled={uploadMutation.isPending}
          >
            <option value="">Auto-detect</option>
            {PROFILE_TYPE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </div>

        {uploadMutation.isPending ? (
          <p className="mt-3 text-xs font-medium text-accent-text">Uploading document...</p>
        ) : null}
      </div>

      {validationError ? (
        <p role="alert" className="text-xs text-failed">
          {validationError}
        </p>
      ) : null}
    </div>
  );
}
