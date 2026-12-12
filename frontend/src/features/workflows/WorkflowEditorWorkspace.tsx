import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm, useWatch } from "react-hook-form";

import type { CredentialRead, ProfileRead, StepAction, WorkflowDetail } from "../../api/types";
import { ModalHandlersSection } from "./ModalHandlersSection";
import { StepEditDrawer } from "./StepEditDrawer";
import { StepsList } from "./StepsList";
import { WorkflowEditorHeader } from "./WorkflowEditorHeader";
import { WorkflowSettingsBar } from "./WorkflowSettingsBar";
import { useWorkflowEditorMutations } from "./useWorkflowEditorMutations";
import {
  createBlankStep,
  renumberSteps,
  toEditorStep,
  workflowSettingsSchema,
  type EditorStep,
  type WorkflowSettingsFormValues,
} from "./workflowHelpers";

export type WorkflowEditorWorkspaceProps = {
  initialWorkflow: WorkflowDetail | null;
  credentials: CredentialRead[];
  profiles: ProfileRead[];
};

function buildDefaultValues(workflow: WorkflowDetail | null): WorkflowSettingsFormValues {
  return {
    name: workflow?.name ?? "",
    description: workflow?.description ?? "",
    start_url: workflow?.start_url ?? "",
    credential_id: workflow?.credential_id ?? "",
    profile_id: workflow?.profile_id ?? "",
    schedule_mode: workflow?.schedule_cron ? "cron" : "manual",
    schedule_cron: workflow?.schedule_cron ?? "",
    headed: workflow?.headed ?? false,
  };
}

export function WorkflowEditorWorkspace({
  initialWorkflow,
  credentials,
  profiles,
}: WorkflowEditorWorkspaceProps) {
  const isNew = initialWorkflow === null;
  const [steps, setSteps] = useState<EditorStep[]>(() =>
    initialWorkflow ? initialWorkflow.steps.map(toEditorStep) : [],
  );
  const [stepsDirty, setStepsDirty] = useState(false);
  const [editingClientKey, setEditingClientKey] = useState<string | null>(null);

  const {
    register,
    control,
    handleSubmit,
    setValue,
    reset,
    formState: { errors, isDirty: formDirty, isSubmitting },
  } = useForm<WorkflowSettingsFormValues>({
    resolver: zodResolver(workflowSettingsSchema),
    defaultValues: buildDefaultValues(initialWorkflow),
  });

  const mutations = useWorkflowEditorMutations({
    initialWorkflow,
    onInvalidStep: setEditingClientKey,
    onStepsSaved: (savedSteps, savedValues) => {
      setSteps(savedSteps);
      setStepsDirty(false);
      reset(savedValues);
    },
  });

  const watchedName = useWatch({ control, name: "name" });
  const watchedScheduleMode = useWatch({ control, name: "schedule_mode" });
  const watchedScheduleCron = useWatch({ control, name: "schedule_cron" });

  const editingIndex = editingClientKey
    ? steps.findIndex((item) => item.clientKey === editingClientKey)
    : -1;
  const editingStep = editingIndex >= 0 ? (steps[editingIndex] ?? null) : null;

  function handleScheduleModeChange(mode: "manual" | "cron") {
    setValue("schedule_mode", mode, { shouldDirty: true, shouldValidate: true });
    if (mode === "manual") {
      setValue("schedule_cron", "", { shouldDirty: true, shouldValidate: true });
    }
  }

  function handleInsertStep(insertIndex: number, action: StepAction) {
    const newStep = createBlankStep(action, insertIndex + 1);
    setSteps((prev) => {
      const next = [...prev];
      next.splice(insertIndex, 0, newStep);
      return renumberSteps(next);
    });
    setStepsDirty(true);
    setEditingClientKey(newStep.clientKey);
  }

  function handleMoveStep(fromIndex: number, toIndex: number) {
    if (toIndex < 0 || toIndex >= steps.length) {
      return;
    }
    setSteps((prev) => {
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      if (!moved) {
        return prev;
      }
      next.splice(toIndex, 0, moved);
      return renumberSteps(next);
    });
    setStepsDirty(true);
  }

  function handleToggleApproval(clientKey: string, nextValue: boolean) {
    setSteps((prev) =>
      prev.map((step) =>
        step.clientKey === clientKey ? { ...step, requires_approval: nextValue } : step,
      ),
    );
    setStepsDirty(true);
  }

  function handleApplyStep(updated: EditorStep) {
    setSteps((prev) =>
      prev.map((step) => (step.clientKey === updated.clientKey ? updated : step)),
    );
    setStepsDirty(true);
    setEditingClientKey(null);
  }

  function handleDeleteStep(clientKey: string) {
    setSteps((prev) => renumberSteps(prev.filter((step) => step.clientKey !== clientKey)));
    setStepsDirty(true);
    setEditingClientKey(null);
  }

  return (
    <>
      <form
        onSubmit={handleSubmit((values) => mutations.saveWorkflow(values, steps))}
        noValidate
        className="space-y-5"
      >
        <WorkflowEditorHeader
          isNew={isNew}
          workflowName={watchedName}
          isDirty={formDirty || stepsDirty}
          isSaving={isSubmitting || mutations.isSaving}
          isRunning={mutations.isRunning}
          isResettingBreaker={mutations.isResettingBreaker}
          isActive={initialWorkflow?.is_active ?? true}
          breakerTripped={initialWorkflow?.breaker_tripped ?? false}
          onRunNow={() => void mutations.triggerRunNow()}
          onResetBreaker={() => void mutations.triggerResetBreaker()}
        />

        <WorkflowSettingsBar
          scheduleMode={watchedScheduleMode}
          scheduleCron={watchedScheduleCron}
          credentials={credentials}
          profiles={profiles}
          register={register}
          control={control}
          errors={errors}
          onScheduleModeChange={handleScheduleModeChange}
        />

        <StepsList
          steps={steps}
          selectedClientKey={editingClientKey}
          onSelectStep={setEditingClientKey}
          onInsertStep={handleInsertStep}
          onMoveStep={handleMoveStep}
          onToggleApproval={handleToggleApproval}
        />

        {initialWorkflow ? (
          <ModalHandlersSection handlers={initialWorkflow.modal_handlers} />
        ) : null}
      </form>

      <StepEditDrawer
        step={editingStep}
        stepOrder={editingIndex + 1}
        onClose={() => setEditingClientKey(null)}
        onApply={handleApplyStep}
        onDelete={handleDeleteStep}
      />
    </>
  );
}
