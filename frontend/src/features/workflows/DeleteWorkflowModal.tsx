import { AlertTriangle } from "lucide-react";

import type { WorkflowRead } from "../../api/types";
import { Button } from "../../components/Button";
import { Modal } from "../../components/Modal";

export type DeleteWorkflowModalProps = {
  workflow: WorkflowRead | null;
  errorMessage: string | null;
  isDeleting: boolean;
  onClose: () => void;
  onConfirm: () => void;
};

export function DeleteWorkflowModal({
  workflow,
  errorMessage,
  isDeleting,
  onClose,
  onConfirm,
}: DeleteWorkflowModalProps) {
  return (
    <Modal
      open={workflow !== null}
      onClose={onClose}
      title="Delete workflow"
      description={
        workflow
          ? `Are you sure you want to delete "${workflow.name}"? Past runs are kept, but the workflow and its steps will be removed.`
          : undefined
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={isDeleting}>
            Cancel
          </Button>
          <Button variant="danger" loading={isDeleting} onClick={onConfirm}>
            Delete workflow
          </Button>
        </>
      }
    >
      {errorMessage ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-md border border-failed-border bg-failed-soft px-3 py-2.5 text-sm text-failed"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      ) : null}
    </Modal>
  );
}
