import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { AlertTriangle, Check, Plus } from "lucide-react";
import { Controller, useForm, useWatch } from "react-hook-form";

import { useCreateProfile } from "../../api/hooks/useProfiles";
import type { DocumentRead, ProfileType } from "../../api/types";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { Input } from "../../components/Input";
import { Select } from "../../components/Select";
import { StatusBadge } from "../../components/StatusBadge";
import { useToast } from "../../context/ToastContext";
import { DocumentPreviewCard } from "./DocumentPreviewCard";
import { ExtractedFieldRow } from "./ExtractedFieldRow";
import {
  PROFILE_TYPE_OPTIONS,
  createEmptyEditableField,
  defaultFileKeyForType,
  editableFieldsToData,
  extractedDataToEditableFields,
  suggestProfileName,
  type EditableField,
} from "./profileConstants";
import { reviewFormSchema, type ReviewFormValues } from "./profileSchemas";

export type DocumentReviewEditorProps = {
  document: DocumentRead;
  onDiscard: () => void;
  onSaved: () => void;
};

export function DocumentReviewEditor({ document, onDiscard, onSaved }: DocumentReviewEditorProps) {
  const { addToast } = useToast();
  const createProfile = useCreateProfile();

  const initialType: ProfileType = document.profile_type_hint ?? "custom";
  const [customFieldIds, setCustomFieldIds] = useState<Set<string>>(() => new Set());
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ReviewFormValues>({
    resolver: zodResolver(reviewFormSchema),
    defaultValues: {
      profileName: suggestProfileName(document.filename, initialType, document.extracted_data),
      profileType: initialType,
      attachOriginalFile: true,
      fileKey: defaultFileKeyForType(initialType),
      fields: extractedDataToEditableFields(document.extracted_data),
    },
  });

  const fields = useWatch({ control, name: "fields" });
  const attachOriginalFile = useWatch({ control, name: "attachOriginalFile" });
  const fileKey = useWatch({ control, name: "fileKey" });
  const lowConfidenceCount = fields.filter((field) => field.confidence === "low").length;
  const isPending = isSubmitting || createProfile.isPending;

  async function onSubmit(values: ReviewFormValues) {
    setServerError(null);
    const parsed = editableFieldsToData(values.fields);
    if (parsed.error) {
      setServerError(parsed.error);
      return;
    }

    const filesPayload: Record<string, string> = values.attachOriginalFile
      ? { [values.fileKey.trim()]: document.id }
      : {};

    try {
      await createProfile.mutateAsync({
        name: values.profileName,
        type: values.profileType,
        data: parsed.data,
        files: filesPayload,
        source_document_id: document.id,
      });
      addToast({
        variant: "success",
        title: "Profile saved",
        description: `${values.profileName} is ready to use in workflows and the extension.`,
      });
      onSaved();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Couldn't save profile.";
      setServerError(message);
      addToast({ variant: "error", title: "Couldn't save profile", description: message });
    }
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <DocumentPreviewCard document={document} />

      <Card className="flex flex-col overflow-hidden lg:col-span-6">
        <form onSubmit={handleSubmit(onSubmit)} noValidate className="flex h-full flex-col">
          <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
            <h2 className="text-base font-semibold text-fg">Extracted fields</h2>
            <StatusBadge status={document.status} label="Extraction done" />
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
            {lowConfidenceCount > 0 ? (
              <div
                role="status"
                className="flex items-start gap-2.5 rounded-md border border-paused-border bg-paused-soft px-3 py-2.5 text-sm text-paused"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  {lowConfidenceCount} {lowConfidenceCount === 1 ? "field needs" : "fields need"} a
                  check. They&apos;re highlighted below.
                </span>
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input
                label="Profile name"
                error={errors.profileName?.message}
                {...register("profileName")}
              />
              <Select
                label="Type"
                error={errors.profileType?.message}
                {...register("profileType")}
              >
                {PROFILE_TYPE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </div>

            <Controller
              control={control}
              name="fields"
              render={({ field: controllerField }) => {
                const currentFields = controllerField.value as EditableField[];
                const fieldsError = errors.fields?.message ?? errors.fields?.root?.message;

                function handleFieldChange(id: string, patch: Partial<EditableField>) {
                  controllerField.onChange(
                    currentFields.map((item) => (item.id === id ? { ...item, ...patch } : item)),
                  );
                }

                function handleRemoveField(id: string) {
                  controllerField.onChange(currentFields.filter((item) => item.id !== id));
                }

                function handleAddField(kind: "text" | "array") {
                  const created = createEmptyEditableField(kind);
                  setCustomFieldIds((prev) => new Set(prev).add(created.id));
                  controllerField.onChange([...currentFields, created]);
                }

                return (
                  <div className="border-t border-border pt-2">
                    {currentFields.length === 0 ? (
                      <p className="py-4 text-sm text-fg-muted">
                        No fields were extracted. Add custom fields below to build this profile.
                      </p>
                    ) : (
                      <div>
                        {currentFields.map((item, index) => (
                          <ExtractedFieldRow
                            key={item.id}
                            field={item}
                            index={index}
                            isCustomKey={customFieldIds.has(item.id)}
                            onChange={handleFieldChange}
                            onRemove={handleRemoveField}
                          />
                        ))}
                      </div>
                    )}

                    {fieldsError ? (
                      <p role="alert" className="mt-2 text-xs text-failed">
                        {fieldsError}
                      </p>
                    ) : null}

                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        leftIcon={<Plus className="h-3.5 w-3.5" aria-hidden="true" />}
                        onClick={() => handleAddField("text")}
                      >
                        Add field
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        leftIcon={<Plus className="h-3.5 w-3.5" aria-hidden="true" />}
                        onClick={() => handleAddField("array")}
                      >
                        Add list field
                      </Button>
                    </div>
                  </div>
                );
              }}
            />

            <div className="space-y-2 rounded-md border border-border bg-subtle p-3">
              <label className="flex items-center gap-2 text-sm font-medium text-fg">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-border text-accent focus:ring-accent"
                  {...register("attachOriginalFile")}
                />
                <span>Attach original file to profile</span>
              </label>
              {attachOriginalFile ? (
                <Input
                  label="File template key"
                  mono
                  error={errors.fileKey?.message}
                  hint={`Used in upload steps as {{profile.files.${fileKey.trim() || "resume"}}}`}
                  {...register("fileKey")}
                />
              ) : null}
            </div>

            {serverError ? (
              <p role="alert" className="text-xs text-failed">
                {serverError}
              </p>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-4">
            <p className="text-xs text-fg-subtle">
              {fields.length} {fields.length === 1 ? "field" : "fields"}
              {lowConfidenceCount > 0 ? ` · ${lowConfidenceCount} to check` : ""}
            </p>
            <div className="flex items-center gap-2">
              <Button type="button" variant="secondary" onClick={onDiscard} disabled={isPending}>
                Discard
              </Button>
              <Button
                type="submit"
                variant="primary"
                leftIcon={<Check className="h-3.5 w-3.5" aria-hidden="true" />}
                loading={isPending}
              >
                Save as profile
              </Button>
            </div>
          </div>
        </form>
      </Card>
    </div>
  );
}
