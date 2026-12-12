import { useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

import { cn } from "../lib/cn";
import { useFocusTrap } from "../lib/useFocusTrap";

export type DrawerProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  side?: "left" | "right";
  hideHeader?: boolean;
  children: ReactNode;
  footer?: ReactNode;
  widthClass?: string;
};

export function Drawer({
  open,
  onClose,
  title,
  subtitle,
  side = "right",
  hideHeader = false,
  children,
  footer,
  widthClass = "w-full max-w-[460px]",
}: DrawerProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);

  useFocusTrap(open, panelRef, onClose);

  if (!open) {
    return null;
  }

  return (
    <div
      className={cn(
        "fixed inset-0 z-50 flex bg-zinc-950/35",
        side === "left" ? "justify-start" : "justify-end",
      )}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={hideHeader ? undefined : titleId}
        aria-label={hideHeader ? title : undefined}
        tabIndex={-1}
        className={cn(
          "flex h-full flex-col bg-panel shadow-toast focus:outline-none",
          side === "left" ? "border-r border-border" : "border-l border-border",
          widthClass,
        )}
      >
        {hideHeader ? (
          <div className="relative flex-1 overflow-y-auto">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close drawer"
              className="absolute right-3 top-3 rounded p-1 text-fg-subtle hover:bg-subtle hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
            {children}
          </div>
        ) : (
          <>
            <div className="flex items-start justify-between gap-4 border-b border-border px-6 py-4">
              <div>
                <h2 id={titleId} className="text-lg font-semibold text-fg">
                  {title}
                </h2>
                {subtitle ? <p className="mt-0.5 text-xs text-fg-subtle">{subtitle}</p> : null}
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close drawer"
                className="rounded p-1 text-fg-subtle hover:bg-subtle hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-6 py-4">{children}</div>
          </>
        )}

        {footer ? (
          <div className="flex items-center justify-end gap-2 border-t border-border px-6 py-4">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}
