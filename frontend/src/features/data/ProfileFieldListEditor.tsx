import { Plus, X } from "lucide-react";

import { Button } from "../../components/Button";
import { Input } from "../../components/Input";
import { Textarea } from "../../components/Textarea";
import { ArrayTagInput } from "./ArrayTagInput";
import { createEmptyEditableField, type EditableField } from "./profileConstants";

export type ProfileFieldListEditorProps = {
  fields: EditableField[];
  onChange: (next: EditableField[]) => void;
  error?: string | null;
};

export function ProfileFieldListEditor({
  fields,
  onChange,
  error,
}: ProfileFieldListEditorProps) {
  function handleFieldChange(id: string, patch: Partial<EditableField>) {
    onChange(fields.map((field) => (field.id === id ? { ...field, ...patch } : field)));
  }

  function handleRemove(id: string) {
    const remaining = fields.filter((field) => field.id !== id);
    onChange(remaining.length > 0 ? remaining : [createEmptyEditableField()]);
  }

  function handleAdd(kind: "text" | "array" = "text") {
    onChange([...fields, createEmptyEditableField(kind)]);
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-fg-subtle">
        Keys are what templates use, e.g.{" "}
        <code className="rounded bg-subtle px-1 py-0.5 font-mono text-fg-muted">
          {"{{profile.<key>}}"}
        </code>
      </p>

      <div className="space-y-2.5">
        {fields.map((field, index) => {
          const rowLabel = field.key.trim() || `Field ${index + 1}`;
          return (
            <div key={field.id} className="grid grid-cols-[140px_1fr_auto] items-start gap-2">
              <Input
                aria-label={`Field key ${index + 1}`}
                placeholder="field_key"
                mono
                value={field.key}
                onChange={(event) => handleFieldChange(field.id, { key: event.target.value })}
              />
              {field.kind === "array" ? (
                <ArrayTagInput
                  label={rowLabel}
                  values={field.arrayValue}
                  onChange={(arrayValue) => handleFieldChange(field.id, { arrayValue })}
                />
              ) : field.kind === "object" ? (
                <Textarea
                  aria-label={`Field value for ${rowLabel}`}
                  mono
                  rows={3}
                  value={field.textValue}
                  hint="Nested JSON object"
                  onChange={(event) =>
                    handleFieldChange(field.id, { textValue: event.target.value })
                  }
                />
              ) : (
                <Input
                  aria-label={`Field value for ${rowLabel}`}
                  placeholder="Value"
                  value={field.textValue}
                  onChange={(event) =>
                    handleFieldChange(field.id, { textValue: event.target.value })
                  }
                />
              )}
              <button
                type="button"
                onClick={() => handleRemove(field.id)}
                aria-label={`Remove ${rowLabel}`}
                className="mt-1.5 rounded p-1.5 text-fg-subtle hover:bg-subtle hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>

      {error ? (
        <p className="text-xs text-failed" role="alert">
          {error}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          leftIcon={<Plus className="h-3.5 w-3.5" aria-hidden="true" />}
          onClick={() => handleAdd("text")}
        >
          Add field
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          leftIcon={<Plus className="h-3.5 w-3.5" aria-hidden="true" />}
          onClick={() => handleAdd("array")}
        >
          Add list field
        </Button>
      </div>
    </div>
  );
}
