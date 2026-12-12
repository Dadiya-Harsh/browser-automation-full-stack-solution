import { forwardRef, useId, type TextareaHTMLAttributes } from "react";

import { cn } from "../lib/cn";

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  error?: string;
  hint?: string;
  mono?: boolean;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { label, error, hint, mono = false, className, id, ...rest },
  ref,
) {
  const generatedId = useId();
  const textareaId = id ?? generatedId;

  return (
    <div className="space-y-1.5">
      {label ? (
        <label htmlFor={textareaId} className="block text-sm font-medium text-fg">
          {label}
        </label>
      ) : null}
      <textarea
        ref={ref}
        id={textareaId}
        aria-invalid={error ? "true" : undefined}
        className={cn(
          "w-full rounded border bg-panel px-3 py-2 text-base text-fg placeholder:text-fg-subtle transition-colors",
          "focus:outline-none focus:ring-2 focus:ring-accent focus:border-accent",
          "disabled:cursor-not-allowed disabled:bg-subtle disabled:text-fg-muted",
          mono && "font-mono text-sm",
          error
            ? "border-failed focus:ring-failed focus:border-failed"
            : "border-border hover:border-border-strong",
          className,
        )}
        {...rest}
      />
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
