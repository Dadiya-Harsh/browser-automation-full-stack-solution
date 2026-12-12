import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { Trash2 } from "lucide-react";
import { Controller, useForm } from "react-hook-form";

import { useCreateProfile, useUpdateProfile } from "../../api/hooks/useProfiles";
import type { ProfileRead } from "../../api/types";
import { Button } from "../../components/Button";
import { Input } from "../../components/Input";
import { Select } from "../../components/Select";
import { useToast } from "../../context/ToastContext";
import { ProfileFieldListEditor } from "./ProfileFieldListEditor";
import {
  PROFILE_TYPE_OPTIONS,
  createEmptyEditableField,
  editableFieldsToData,
  profileDataToEditableFields,
  type EditableField,
} from "./profileConstants";
import { profileFormSchema, type ProfileFormValues } from "./profileSchemas";

export type ProfileFormProps = {
  profile: ProfileRead | null;
  onClose: () => void;
  onRequestDelete?: (profile: ProfileRead) => void;
  onPendingChange?: (pending: boolean) => void;
};

export function ProfileForm({
  profile,
  onClose,
  onRequestDelete,
  onPendingChange,
}: ProfileFormProps) {
  const { addToast } = useToast();
  const createProfile = useCreateProfile();
  const updateProfile = useUpdateProfile();
  const [serverError, setServerError] = useState<string | null>(null);

  const isEdit = Boolean(profile);

  const {
    register,
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ProfileFormValues>({
    resolver: zodResolver(profileFormSchema),
    defaultValues: {
      name: profile?.name ?? "",
      type: profile?.type ?? "candidate",
      fields: profile ? profileDataToEditableFields(profile.data) : [createEmptyEditableField()],
    },
  });

  const isPending = isSubmitting || createProfile.isPending || updateProfile.isPending;

  async function onSubmit(values: ProfileFormValues) {
    setServerError(null);
    const parsed = editableFieldsToData(values.fields);
    if (parsed.error) {
      setServerError(parsed.error);
      return;
    }

    onPendingChange?.(true);
    try {
      if (profile) {
        await updateProfile.mutateAsync({
          id: profile.id,
          data: {
            name: values.name,
            type: values.type,
            data: parsed.data,
          },
        });
        addToast({
          variant: "success",
          title: "Profile updated",
          description: `${values.name} was saved.`,
        });
      } else {
        await createProfile.mutateAsync({
          name: values.name,
          type: values.type,
          data: parsed.data,
          files: {},
        });
        addToast({
          variant: "success",
          title: "Profile created",
          description: `${values.name} is ready to use.`,
        });
      }
      onPendingChange?.(false);
      onClose();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Couldn't save profile.";
      setServerError(message);
      addToast({ variant: "error", title: "Couldn't save profile", description: message });
    } finally {
      onPendingChange?.(false);
    }
  }

  const fieldsError = errors.fields?.message ?? errors.fields?.root?.message ?? serverError;

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Input
          label="Profile name"
          placeholder="Rahul Shah - candidate"
          error={errors.name?.message}
          {...register("name")}
        />
        <Select label="Type" error={errors.type?.message} {...register("type")}>
          {PROFILE_TYPE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      </div>

      <div className="border-t border-border pt-4">
        <Controller
          control={control}
          name="fields"
          render={({ field }) => (
            <ProfileFieldListEditor
              fields={field.value as EditableField[]}
              onChange={field.onChange}
              error={fieldsError}
            />
          )}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        <div>
          {isEdit && profile && onRequestDelete ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-failed hover:bg-failed-soft hover:text-failed"
              leftIcon={<Trash2 className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => onRequestDelete(profile)}
              disabled={isPending}
            >
              Delete profile
            </Button>
          ) : null}
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" variant="secondary" onClick={onClose} disabled={isPending}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={isPending}>
            {isEdit ? "Save changes" : "Create profile"}
          </Button>
        </div>
      </div>
    </form>
  );
}
