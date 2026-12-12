import { Check, Info, Sparkles, X } from "lucide-react";

import { useToast, type ToastVariant } from "../context/ToastContext";
import { cn } from "../lib/cn";
import { Button } from "./Button";

function variantIcon(variant: ToastVariant) {
  switch (variant) {
    case "success":
      return <Check className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />;
    case "error":
      return <X className="h-4 w-4 shrink-0 text-failed" aria-hidden="true" />;
    case "healed":
      return <Sparkles className="h-4 w-4 shrink-0 text-healed" aria-hidden="true" />;
    case "info":
      return <Info className="h-4 w-4 shrink-0 text-accent-text" aria-hidden="true" />;
  }
}

export function Toaster() {
  const { toasts, dismissToast } = useToast();

  if (toasts.length === 0) {
    return null;
  }

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed bottom-5 right-5 z-50 flex w-full max-w-sm flex-col gap-2"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role={toast.variant === "error" ? "alert" : "status"}
          className={cn(
            "pointer-events-auto flex items-start gap-3 rounded-lg border border-border bg-panel p-3.5 shadow-toast",
          )}
        >
          <div className="mt-0.5">{variantIcon(toast.variant)}</div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-fg">{toast.title}</p>
            {toast.description ? (
              <p className="mt-0.5 text-xs text-fg-muted">{toast.description}</p>
            ) : null}
          </div>
          {toast.action ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                toast.action?.onClick();
                dismissToast(toast.id);
              }}
            >
              {toast.action.label}
            </Button>
          ) : null}
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => dismissToast(toast.id)}
            className="rounded p-0.5 text-fg-subtle hover:bg-subtle hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
}
