import { AlertTriangle } from "lucide-react";

import { Button } from "./Button";
import { Modal } from "./Modal";

export type ConfirmDeleteModalProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  description: string;
  conflictMessage?: string | null;
  onConfirm: () => void;
  onConfirmForce: () => void;
  isPending?: boolean;
  confirmLabel?: string;
};

export function ConfirmDeleteModal({
  open,
  onClose,
  title,
  description,
  conflictMessage,
  onConfirm,
  onConfirmForce,
  isPending = false,
  confirmLabel = "Delete",
}: ConfirmDeleteModalProps) {
  const hasConflict = Boolean(conflictMessage);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={isPending}>
            Cancel
          </Button>
          {hasConflict ? (
            <Button variant="danger" onClick={onConfirmForce} loading={isPending}>
              Delete anyway
            </Button>
          ) : (
            <Button variant="danger" onClick={onConfirm} loading={isPending}>
              {confirmLabel}
            </Button>
          )}
        </>
      }
    >
      {hasConflict ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-md border border-paused-border bg-paused-soft px-3 py-2.5 text-sm text-paused"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{conflictMessage}</span>
        </div>
      ) : (
        <p className="text-sm text-fg-muted">This action cannot be undone.</p>
      )}
    </Modal>
  );
}
