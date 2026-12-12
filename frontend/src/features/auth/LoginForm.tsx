import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { AlertTriangle, Eye, EyeOff } from "lucide-react";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { ApiError } from "../../api/client";
import { useLogin } from "../../api/hooks/useAuth";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { Input } from "../../components/Input";
import { useToast } from "../../context/ToastContext";
import { DemoCredentialsCard } from "./DemoCredentialsCard";

const DEMO_EMAIL = "demo@autofill.local";
const DEMO_PASSWORD = "demo1234";

const loginSchema = z.object({
  email: z.string().trim().min(1, "Enter your email address").email("Enter a valid email"),
  password: z.string().min(1, "Enter your password"),
});

type LoginFormValues = z.infer<typeof loginSchema>;

export type LoginFormProps = {
  onSuccess: () => void;
};

export function LoginForm({ onSuccess }: LoginFormProps) {
  const { addToast } = useToast();
  const login = useLogin();

  const [showPassword, setShowPassword] = useState(false);
  const [showForgotHint, setShowForgotHint] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "" },
  });

  async function onSubmit(values: LoginFormValues) {
    setServerError(null);
    try {
      await login.mutateAsync(values);
      addToast({ variant: "success", title: "Signed in" });
      onSuccess();
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 401) {
          setServerError("Wrong email or password. Check both and try again.");
        } else {
          setServerError(error.message);
        }
      } else {
        setServerError("Couldn't reach the API. Please try again.");
      }
    }
  }

  function handleFillDemo() {
    setServerError(null);
    setValue("email", DEMO_EMAIL, { shouldValidate: true });
    setValue("password", DEMO_PASSWORD, { shouldValidate: true });
  }

  return (
    <div className="space-y-5">
      <Card className="p-6">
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
            label="Email"
            type="email"
            autoComplete="email"
            placeholder="alex@example.com"
            error={errors.email?.message}
            {...register("email")}
          />

          <Input
            label="Password"
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            error={errors.password?.message}
            labelAction={
              <button
                type="button"
                onClick={() => setShowForgotHint((prev) => !prev)}
                className="text-xs font-medium text-accent-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                Forgot password?
              </button>
            }
            endAdornment={
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="rounded p-1 text-fg-subtle hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                {showPassword ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            }
            {...register("password")}
          />

          {showForgotHint ? (
            <p className="rounded border border-border bg-subtle px-3 py-2 text-xs text-fg-muted">
              Ask your workspace administrator to reset your password or use the demo account below
              in local review environments.
            </p>
          ) : null}

          <Button
            type="submit"
            variant="primary"
            size="lg"
            className="w-full"
            loading={isSubmitting || login.isPending}
          >
            Sign in
          </Button>
        </form>
      </Card>

      <DemoCredentialsCard email={DEMO_EMAIL} password={DEMO_PASSWORD} onFill={handleFillDemo} />
    </div>
  );
}
