import { useState } from "react";
import { Plus } from "lucide-react";

import type { StepAction } from "../../api/types";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { EmptyState } from "../../components/EmptyState";
import { StepActionPicker } from "./StepActionPicker";
import { StepCard } from "./StepCard";
import { formatStepOrder, type EditorStep } from "./workflowHelpers";

export type StepsListProps = {
  steps: EditorStep[];
  selectedClientKey: string | null;
  onSelectStep: (clientKey: string) => void;
  onInsertStep: (insertIndex: number, action: StepAction) => void;
  onMoveStep: (fromIndex: number, toIndex: number) => void;
  onToggleApproval: (clientKey: string, next: boolean) => void;
};

export function StepsList({
  steps,
  selectedClientKey,
  onSelectStep,
  onInsertStep,
  onMoveStep,
  onToggleApproval,
}: StepsListProps) {
  const [openPickerIndex, setOpenPickerIndex] = useState<number | null>(null);
  const [topAddOpen, setTopAddOpen] = useState(false);

  function handleSelectAction(insertIndex: number, action: StepAction) {
    setOpenPickerIndex(null);
    setTopAddOpen(false);
    onInsertStep(insertIndex, action);
  }

  return (
    <Card className="p-4">
      <div className="relative mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h2 className="text-base font-semibold text-fg">Steps</h2>
          <span className="text-xs text-fg-subtle">
            {steps.length} {steps.length === 1 ? "step" : "steps"}
          </span>
        </div>

        <div className="relative" data-action-picker-trigger="top">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            leftIcon={<Plus className="h-3.5 w-3.5" aria-hidden="true" />}
            onClick={() => {
              setOpenPickerIndex(null);
              setTopAddOpen((prev) => !prev);
            }}
          >
            Add step
          </Button>
          {topAddOpen ? (
            <div className="absolute right-0 top-full z-30 mt-2 w-96 max-w-[90vw]">
              <StepActionPicker
                title="Add step at end"
                triggerId="top"
                onSelect={(action) => handleSelectAction(steps.length, action)}
                onClose={() => setTopAddOpen(false)}
              />
            </div>
          ) : null}
        </div>
      </div>

      {steps.length === 0 ? (
        <EmptyState
          title="No steps yet"
          description="Add your first browser action to start building this workflow."
          actions={
            <Button
              type="button"
              variant="primary"
              size="sm"
              data-action-picker-trigger="top"
              leftIcon={<Plus className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={() => setTopAddOpen(true)}
            >
              Add first step
            </Button>
          }
          className="border-dashed py-10"
        />
      ) : (
        <div className="space-y-1">
          {steps.map((step, index) => {
            const afterOrder = formatStepOrder(index + 1);
            const insertIndex = index + 1;
            const isPickerOpen = openPickerIndex === insertIndex;
            const triggerId = `insert-${insertIndex}`;

            return (
              <div key={step.clientKey} className="space-y-1">
                <StepCard
                  step={step}
                  index={index}
                  totalSteps={steps.length}
                  selected={selectedClientKey === step.clientKey}
                  onSelect={() => onSelectStep(step.clientKey)}
                  onMoveUp={() => onMoveStep(index, index - 1)}
                  onMoveDown={() => onMoveStep(index, index + 1)}
                  onToggleApproval={(next) => onToggleApproval(step.clientKey, next)}
                />

                <div className="relative flex items-center justify-center py-1">
                  <div className="absolute inset-x-0 top-1/2 border-t border-border" />
                  <button
                    type="button"
                    data-action-picker-trigger={triggerId}
                    onClick={() => {
                      setTopAddOpen(false);
                      setOpenPickerIndex((prev) => (prev === insertIndex ? null : insertIndex));
                    }}
                    aria-label={`Insert step after ${afterOrder}`}
                    className="relative z-10 flex h-6 w-6 items-center justify-center rounded-full border border-border bg-panel text-fg-muted transition-colors hover:border-accent hover:bg-accent hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>

                  {isPickerOpen ? (
                    <div className="absolute top-full z-30 mt-1.5 w-full max-w-md">
                      <StepActionPicker
                        title={`Insert step after ${afterOrder}`}
                        triggerId={triggerId}
                        onSelect={(action) => handleSelectAction(insertIndex, action)}
                        onClose={() => setOpenPickerIndex(null)}
                      />
                    </div>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}
