import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from "react";

import { cn } from "../lib/cn";

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  warning?: string;
  hint?: string;
  mono?: boolean;
  labelAction?: ReactNode;
  endAdornment?: ReactNode;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  {
    label,
    error,
    warning,
    hint,
    mono = false,
    labelAction,
    endAdornment,
    className,
    id,
    ...rest
  },
  ref,
) {
  const generatedId = useId();
  const inputId = id ?? generatedId;

  return (
    <div className="space-y-1.5">
      {label ? (
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={inputId} className="block text-sm font-medium text-fg">
            {label}
          </label>
          {labelAction}
        </div>
      ) : null}
      <div className="relative">
        <input
          ref={ref}
          id={inputId}
          aria-invalid={error ? "true" : undefined}
          className={cn(
            "h-9 w-full rounded border bg-panel px-3 text-base text-fg placeholder:text-fg-subtle transition-colors",
            "focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent",
            "disabled:cursor-not-allowed disabled:bg-subtle disabled:text-fg-muted",
            mono && "font-mono text-sm",
            error
              ? "border-failed focus:ring-failed focus:border-failed"
              : warning
                ? "border-paused focus:ring-paused focus:border-paused"
                : "border-border hover:border-border-strong",
            endAdornment ? "pr-9" : null,
            className,
          )}
          {...rest}
        />
        {endAdornment ? (
          <div className="absolute inset-y-0 right-2 flex items-center">{endAdornment}</div>
        ) : null}
      </div>
      {error ? (
        <p className="text-xs text-failed" role="alert">
          {error}
        </p>
      ) : warning ? (
        <p className="text-xs text-paused">{warning}</p>
      ) : hint ? (
        <p className="text-xs text-fg-subtle">{hint}</p>
      ) : null}
    </div>
  );
});
