import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { useChangePassword, useCurrentUser } from "../../api/hooks/useAuth";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { Input } from "../../components/Input";
import { useToast } from "../../context/ToastContext";

// Matches MIN_PASSWORD_LENGTH in backend/app/schemas/auth.py.
export const MIN_PASSWORD_LENGTH = 8;
const HTTP_UNAUTHORIZED = 401;

const passwordSchema = z
  .object({
    current_password: z.string().min(1, "Enter your current password"),
    new_password: z
      .string()
      .min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters`),
    confirm_password: z.string().min(1, "Confirm the new password"),
  })
  .refine((values) => values.new_password === values.confirm_password, {
    path: ["confirm_password"],
    message: "Passwords do not match",
  });

type PasswordFormValues = z.infer<typeof passwordSchema>;

export function AccountSection() {
  const { addToast } = useToast();
  const { data: user } = useCurrentUser();
  const changePassword = useChangePassword();
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors },
  } = useForm<PasswordFormValues>({
    resolver: zodResolver(passwordSchema),
    defaultValues: { current_password: "", new_password: "", confirm_password: "" },
  });

  async function onSubmit(values: PasswordFormValues) {
    try {
      await changePassword.mutateAsync({
        current_password: values.current_password,
        new_password: values.new_password,
      });
      reset();
      addToast({ variant: "success", title: "Password updated" });
    } catch (error) {
      const status = (error as { status?: number }).status;
      if (status === HTTP_UNAUTHORIZED) {
        setError("current_password", { message: "Current password is incorrect" });
        return;
      }
      const message = error instanceof Error ? error.message : "Couldn't update the password.";
      addToast({ variant: "error", title: "Couldn't update password", description: message });
    }
  }

  return (
    <Card id="settings-account" className="scroll-mt-4 p-5">
      <h2 className="text-base font-semibold text-fg">Account</h2>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-b border-border pb-4">
        <div>
          <p className="text-sm font-medium text-fg">Email</p>
          <p className="text-sm text-fg-muted">{user?.email ?? "—"}</p>
        </div>
        <p className="text-sm text-fg-subtle">Ask an admin to change</p>
      </div>
      <form onSubmit={handleSubmit(onSubmit)} noValidate className="mt-4 space-y-4">
        <h3 className="text-sm font-medium text-fg">Change password</h3>
        <div className="grid gap-4 md:grid-cols-3">
          <Input
            label="Current password"
            type="password"
            autoComplete="current-password"
            error={errors.current_password?.message}
            {...register("current_password")}
          />
          <Input
            label="New password"
            type="password"
            autoComplete="new-password"
            hint={`At least ${MIN_PASSWORD_LENGTH} characters`}
            error={errors.new_password?.message}
            {...register("new_password")}
          />
          <Input
            label="Confirm new password"
            type="password"
            autoComplete="new-password"
            error={errors.confirm_password?.message}
            {...register("confirm_password")}
          />
        </div>
        <Button type="submit" loading={changePassword.isPending}>
          Update password
        </Button>
      </form>
    </Card>
  );
}
