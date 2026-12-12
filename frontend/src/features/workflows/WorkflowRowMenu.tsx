import { useEffect, useRef, useState } from "react";
import { Copy, MoreHorizontal, Pencil, RotateCcw, Trash2 } from "lucide-react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";

import type { WorkflowRead } from "../../api/types";

export type WorkflowRowMenuProps = {
  workflow: WorkflowRead;
  onDuplicate: (workflow: WorkflowRead) => void;
  onDelete: (workflow: WorkflowRead) => void;
  onResetBreaker: (workflow: WorkflowRead) => void;
  isDuplicating: boolean;
  isResetting: boolean;
};

type MenuPosition = {
  top: number;
  right: number;
};

const MENU_HEIGHT_ESTIMATE = 160;
const MENU_GAP = 4;

export function WorkflowRowMenu({
  workflow,
  onDuplicate,
  onDelete,
  onResetBreaker,
  isDuplicating,
  isResetting,
}: WorkflowRowMenuProps) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<MenuPosition>({ top: 0, right: 0 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  function updatePosition() {
    const trigger = triggerRef.current;
    if (!trigger) {
      return;
    }
    const rect = trigger.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const top =
      spaceBelow < MENU_HEIGHT_ESTIMATE && rect.top > MENU_HEIGHT_ESTIMATE
        ? Math.max(8, rect.top - MENU_HEIGHT_ESTIMATE - MENU_GAP)
        : rect.bottom + MENU_GAP;
    const right = Math.max(8, window.innerWidth - rect.right);
    setPosition({ top, right });
  }

  useEffect(() => {
    if (!open) {
      return;
    }
    function handleOutsideClick(event: MouseEvent) {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    }
    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }
    function handleViewportChange() {
      setOpen(false);
    }
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleEscape);
    window.addEventListener("scroll", handleViewportChange, true);
    window.addEventListener("resize", handleViewportChange);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleEscape);
      window.removeEventListener("scroll", handleViewportChange, true);
      window.removeEventListener("resize", handleViewportChange);
    };
  }, [open]);

  return (
    <div className="relative inline-block text-left">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          if (!open) {
            updatePosition();
          }
          setOpen((prev) => !prev);
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Actions for ${workflow.name}`}
        className="flex h-7 w-7 items-center justify-center rounded text-fg-muted transition-colors hover:bg-subtle hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
      </button>

      {open
        ? createPortal(
            <div
              ref={menuRef}
              role="menu"
              style={{ top: `${position.top}px`, right: `${position.right}px` }}
              className="fixed z-50 w-44 rounded-md border border-border bg-panel py-1 shadow-toast"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  navigate(`/workflows/${workflow.id}`);
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-fg hover:bg-subtle focus-visible:bg-subtle focus-visible:outline-none"
              >
                <Pencil className="h-3.5 w-3.5 text-fg-muted" aria-hidden="true" />
                <span>Edit</span>
              </button>

              <button
                type="button"
                role="menuitem"
                disabled={isDuplicating}
                onClick={() => {
                  setOpen(false);
                  onDuplicate(workflow);
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-fg hover:bg-subtle focus-visible:bg-subtle focus-visible:outline-none disabled:opacity-50"
              >
                <Copy className="h-3.5 w-3.5 text-fg-muted" aria-hidden="true" />
                <span>Duplicate</span>
              </button>

              {workflow.breaker_tripped ? (
                <button
                  type="button"
                  role="menuitem"
                  disabled={isResetting}
                  onClick={() => {
                    setOpen(false);
                    onResetBreaker(workflow);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-paused hover:bg-subtle focus-visible:bg-subtle focus-visible:outline-none disabled:opacity-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Reset breaker</span>
                </button>
              ) : null}

              <div className="my-1 border-t border-border" />

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onDelete(workflow);
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-failed hover:bg-failed-soft focus-visible:bg-failed-soft focus-visible:outline-none"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Delete</span>
              </button>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
