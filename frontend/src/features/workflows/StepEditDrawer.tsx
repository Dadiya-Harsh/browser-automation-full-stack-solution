import { Trash2 } from "lucide-react";

import { Button } from "../../components/Button";
import { Drawer } from "../../components/Drawer";
import { StepEditForm } from "./StepEditForm";
import { formatStepOrder, type EditorStep } from "./workflowHelpers";

export type StepEditDrawerProps = {
  step: EditorStep | null;
  stepOrder: number;
  onClose: () => void;
  onApply: (updated: EditorStep) => void;
  onDelete: (clientKey: string) => void;
};

export function StepEditDrawer({
  step,
  stepOrder,
  onClose,
  onApply,
  onDelete,
}: StepEditDrawerProps) {
  if (!step) {
    return null;
  }

  const formId = `step-edit-form-${step.clientKey}`;

  return (
    <Drawer
      open
      onClose={onClose}
      title="Edit step"
      subtitle={`Step ${formatStepOrder(stepOrder)}`}
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <Button
            type="button"
            variant="ghost"
            size="md"
            leftIcon={<Trash2 className="h-3.5 w-3.5" aria-hidden="true" />}
            onClick={() => onDelete(step.clientKey)}
            className="text-failed hover:bg-failed-soft hover:text-failed"
          >
            Delete step
          </Button>
          <div className="flex items-center gap-2">
            <Button type="button" variant="secondary" size="md" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" form={formId} variant="primary" size="md">
              Apply
            </Button>
          </div>
        </div>
      }
    >
      <StepEditForm key={step.clientKey} formId={formId} step={step} onApply={onApply} />
    </Drawer>
  );
}
