import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { AlertTriangle, Eye, EyeOff, Lock } from "lucide-react";
import { useForm } from "react-hook-form";

import { useCreateCredential, useUpdateCredential } from "../../api/hooks/useCredentials";
import type { CredentialRead, CredentialUpdate } from "../../api/types";
import { Button } from "../../components/Button";
import { Input } from "../../components/Input";
import { useToast } from "../../context/ToastContext";
import {
  createCredentialSchema,
  editCredentialSchema,
  type CredentialFormValues,
} from "./credentialSchema";

export type CredentialFormProps = {
  credential: CredentialRead | null;
  onClose: () => void;
  onPendingChange?: (pending: boolean) => void;
};

export function CredentialForm({
  credential,
  onClose,
  onPendingChange,
}: CredentialFormProps) {
  const { addToast } = useToast();
  const createMutation = useCreateCredential();
  const updateMutation = useUpdateCredential();

  const [showPassword, setShowPassword] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const isEdit = Boolean(credential);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<CredentialFormValues>({
    resolver: zodResolver(isEdit ? editCredentialSchema : createCredentialSchema),
    defaultValues: {
      name: credential?.name ?? "",
      site_url: credential?.site_url ?? "",
      username: credential?.username ?? "",
      password: "",
      clear_session: false,
    },
  });

  const isPending = isSubmitting || createMutation.isPending || updateMutation.isPending;

  async function onSubmit(values: CredentialFormValues) {
    setServerError(null);
    onPendingChange?.(true);
    try {
      if (credential) {
        const patch: CredentialUpdate = {
          name: values.name,
          site_url: values.site_url,
          username: values.username,
          clear_session: values.clear_session,
        };
        if (values.password.length > 0) {
          patch.password = values.password;
        }
        await updateMutation.mutateAsync({ id: credential.id, data: patch });
        addToast({
          variant: "success",
          title: "Credential updated",
          description: `${values.name} was saved.`,
        });
      } else {
        await createMutation.mutateAsync({
          name: values.name,
          site_url: values.site_url,
          username: values.username,
          password: values.password,
        });
        addToast({
          variant: "success",
          title: "Credential added",
          description: `${values.name} is encrypted and ready for workflows.`,
        });
      }
      onPendingChange?.(false);
      onClose();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Couldn't save credential.";
      setServerError(message);
      addToast({ variant: "error", title: "Couldn't save credential", description: message });
    } finally {
      onPendingChange?.(false);
    }
  }

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
      {serverError ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-md border border-failed-border bg-failed-soft px-3 py-2.5 text-sm text-failed"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{serverError}</span>
        </div>
      ) : null}

      <Input
        label="Name"
        placeholder="Mock vendor portal"
        hint="Shown in the workflow editor dropdown."
        error={errors.name?.message}
        {...register("name")}
      />

      <Input
        label="Site URL"
        type="url"
        mono
        placeholder="https://vendors.mock-portal.test"
        error={errors.site_url?.message}
        {...register("site_url")}
      />

      <Input
        label="Username"
        placeholder="vendor-ops@example.com"
        autoComplete="off"
        error={errors.username?.message}
        {...register("username")}
      />

      <Input
        label="Password"
        type={showPassword ? "text" : "password"}
        autoComplete="new-password"
        placeholder={isEdit ? "Leave blank to keep current password" : "Enter password"}
        error={errors.password?.message}
        endAdornment={
          <button
            type="button"
            onClick={() => setShowPassword((prev) => !prev)}
            aria-label={showPassword ? "Hide password" : "Show password"}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-fg-subtle hover:bg-subtle hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            {showPassword ? (
              <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{showPassword ? "Hide" : "Show"}</span>
          </button>
        }
        {...register("password")}
      />

      <div className="flex items-start gap-2.5 rounded-md border border-border bg-subtle px-3 py-2.5 text-xs text-fg-muted">
        <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-fg-subtle" aria-hidden="true" />
        <span>
          Passwords are encrypted and can&apos;t be viewed after saving. To change one, edit the
          credential and type a new password.
        </span>
      </div>

      {isEdit ? (
        <div className="rounded-md border border-border px-3 py-2.5">
          <label className="flex items-center gap-2 text-sm font-medium text-fg">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-border text-accent focus:ring-accent"
              {...register("clear_session")}
            />
            <span>Clear saved browser session</span>
          </label>
          <p className="mt-1 pl-6 text-xs text-fg-subtle">
            Forces a fresh login on the next workflow run.
          </p>
        </div>
      ) : null}

      <div className="flex items-center justify-end gap-2 pt-2">
        <Button type="button" variant="secondary" onClick={onClose} disabled={isPending}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={isPending}>
          Save credential
        </Button>
      </div>
    </form>
  );
}
