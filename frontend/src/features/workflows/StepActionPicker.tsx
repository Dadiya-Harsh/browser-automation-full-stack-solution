import { useEffect, useRef } from "react";

import type { StepAction } from "../../api/types";
import { STEP_ACTIONS } from "./workflowHelpers";

export type StepActionPickerProps = {
  title: string;
  triggerId: string;
  onSelect: (action: StepAction) => void;
  onClose: () => void;
};

export function StepActionPicker({
  title,
  triggerId,
  onSelect,
  onClose,
}: StepActionPickerProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      const target = event.target as Element | null;
      if (
        (target && containerRef.current?.contains(target)) ||
        target?.closest(`[data-action-picker-trigger="${triggerId}"]`)
      ) {
        return;
      }
      onClose();
    }
    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [onClose, triggerId]);

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-label={title}
      className="z-30 w-full max-w-md rounded-lg border border-border bg-panel p-3 shadow-toast"
    >
      <p className="mb-2 text-xs font-medium text-fg-muted">{title}</p>
      <div className="grid grid-cols-3 gap-1.5">
        {STEP_ACTIONS.map((item) => (
          <button
            key={item.value}
            type="button"
            onClick={() => onSelect(item.value)}
            className="rounded border border-border bg-panel px-2.5 py-1.5 text-left text-xs font-medium text-fg transition-colors hover:border-border-strong hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            {item.label}
          </button>
        ))}
      </div>
    </div>
  );
}
