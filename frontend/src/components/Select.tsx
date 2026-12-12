import { forwardRef, useId, type SelectHTMLAttributes } from "react";

import { cn } from "../lib/cn";

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  error?: string;
  hint?: string;
}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { label, error, hint, className, id, children, ...rest },
  ref,
) {
  const generatedId = useId();
  const selectId = id ?? generatedId;

  return (
    <div className="space-y-1.5">
      {label ? (
        <label htmlFor={selectId} className="block text-sm font-medium text-fg">
          {label}
        </label>
      ) : null}
      <select
        ref={ref}
        id={selectId}
        aria-invalid={error ? "true" : undefined}
        className={cn(
          "h-9 w-full rounded border bg-panel px-3 text-base text-fg transition-colors",
          "focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent",
          "disabled:cursor-not-allowed disabled:bg-subtle disabled:text-fg-muted",
          error
            ? "border-failed focus:ring-failed focus:border-failed"
            : "border-border hover:border-border-strong",
          className,
        )}
        {...rest}
      >
        {children}
      </select>
      {error ? (
        <p className="text-xs text-failed" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs text-fg-subtle">{hint}</p>
      ) : null}
    </div>
  );
});
