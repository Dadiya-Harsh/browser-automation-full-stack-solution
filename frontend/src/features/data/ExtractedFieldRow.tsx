import { AlertTriangle, X } from "lucide-react";

import type { Confidence } from "../../api/types";
import { Input } from "../../components/Input";
import { Textarea } from "../../components/Textarea";
import { ArrayTagInput } from "./ArrayTagInput";
import { formatFieldLabel, type EditableField } from "./profileConstants";

const LONG_FIELD_THRESHOLD = 80;

const CONFIDENCE_LABELS: Record<Confidence, string> = {
  high: "High confidence",
  medium: "Medium confidence",
  low: "Low confidence",
  none: "Not found",
};

export type ExtractedFieldRowProps = {
  field: EditableField;
  index: number;
  isCustomKey: boolean;
  onChange: (id: string, patch: Partial<EditableField>) => void;
  onRemove: (id: string) => void;
};

export function ExtractedFieldRow({
  field,
  index,
  isCustomKey,
  onChange,
  onRemove,
}: ExtractedFieldRowProps) {
  const isLowConfidence = field.confidence === "low";
  const label = field.key.trim() ? formatFieldLabel(field.key) : `Field ${index + 1}`;
  const useTextarea =
    field.kind === "object" ||
    (field.kind === "text" &&
      (field.textValue.length > LONG_FIELD_THRESHOLD || field.textValue.includes("\n")));

  return (
    <div className="grid grid-cols-1 gap-3 border-b border-border py-3 last:border-b-0 sm:grid-cols-[160px_1fr_auto] sm:items-start">
      <div className="space-y-1">
        {isCustomKey ? (
          <Input
            aria-label={`Custom field key ${index + 1}`}
            placeholder="field_key"
            mono
            value={field.key}
            onChange={(event) => onChange(field.id, { key: event.target.value })}
          />
        ) : (
          <div>
            <p className="text-sm font-medium text-fg">{label}</p>
            <p className="font-mono text-xs text-fg-subtle">{field.key}</p>
          </div>
        )}
        {field.confidence ? (
          <p className={isLowConfidence ? "text-xs font-medium text-paused" : "text-xs text-fg-subtle"}>
            {CONFIDENCE_LABELS[field.confidence]}
          </p>
        ) : null}
      </div>

      <div className="space-y-1.5">
        {field.kind === "array" ? (
          <ArrayTagInput
            label={label}
            values={field.arrayValue}
            isWarning={isLowConfidence}
            onChange={(arrayValue) => onChange(field.id, { arrayValue })}
          />
        ) : useTextarea ? (
          <Textarea
            aria-label={label}
            rows={3}
            mono={field.kind === "object"}
            value={field.textValue}
            className={isLowConfidence ? "border-paused-border bg-paused-soft" : undefined}
            onChange={(event) => onChange(field.id, { textValue: event.target.value })}
          />
        ) : (
          <Input
            aria-label={label}
            value={field.textValue}
            className={isLowConfidence ? "border-paused-border bg-paused-soft" : undefined}
            onChange={(event) => onChange(field.id, { textValue: event.target.value })}
          />
        )}

        {isLowConfidence ? (
          <p className="flex items-center gap-1 text-xs text-paused">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Low confidence. Check against the document.</span>
          </p>
        ) : null}
      </div>

      <button
        type="button"
        onClick={() => onRemove(field.id)}
        aria-label={`Remove ${label}`}
        className="mt-1 self-start rounded p-1.5 text-fg-subtle hover:bg-subtle hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
