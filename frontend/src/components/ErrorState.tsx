import { AlertTriangle, RotateCw } from "lucide-react";

import { cn } from "../lib/cn";
import { Button } from "./Button";

export type ErrorStateProps = {
  title: string;
  message: string;
  code?: string;
  onRetry?: () => void;
  className?: string;
};

export function ErrorState({ title, message, code, onRetry, className }: ErrorStateProps) {
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col items-center justify-center rounded-lg border border-failed-border bg-failed-soft px-6 py-10 text-center",
        className,
      )}
    >
      <AlertTriangle className="mb-2 h-5 w-5 text-failed" aria-hidden="true" />
      <h3 className="text-base font-semibold text-failed">{title}</h3>
      <p className="mt-1 max-w-lg text-sm text-fg-muted">{message}</p>
      <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
        {onRetry ? (
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<RotateCw className="h-3.5 w-3.5" aria-hidden="true" />}
            onClick={onRetry}
          >
            Retry
          </Button>
        ) : null}
        {code ? <span className="font-mono text-xs text-fg-subtle">{code}</span> : null}
      </div>
    </div>
  );
}
