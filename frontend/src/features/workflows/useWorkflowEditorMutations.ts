import { useNavigate } from "react-router-dom";

import {
  useCreateWorkflow,
  useResetBreaker,
  useRunWorkflow,
  useSaveWorkflowSteps,
  useUpdateWorkflow,
} from "../../api/hooks/useWorkflows";
import type { WorkflowDetail } from "../../api/types";
import { useToast } from "../../context/ToastContext";
import {
  toEditorStep,
  toStepInput,
  validateEditorSteps,
  type EditorStep,
  type WorkflowSettingsFormValues,
} from "./workflowHelpers";

type UseWorkflowEditorMutationsParams = {
  initialWorkflow: WorkflowDetail | null;
  onInvalidStep: (clientKey: string) => void;
  onStepsSaved: (savedSteps: EditorStep[], savedValues: WorkflowSettingsFormValues) => void;
};

export function useWorkflowEditorMutations({
  initialWorkflow,
  onInvalidStep,
  onStepsSaved,
}: UseWorkflowEditorMutationsParams) {
  const navigate = useNavigate();
  const { addToast } = useToast();

  const createWorkflow = useCreateWorkflow();
  const updateWorkflow = useUpdateWorkflow();
  const saveWorkflowSteps = useSaveWorkflowSteps();
  const runWorkflow = useRunWorkflow();
  const resetBreaker = useResetBreaker();

  const isSaving =
    createWorkflow.isPending || updateWorkflow.isPending || saveWorkflowSteps.isPending;

  async function saveWorkflow(values: WorkflowSettingsFormValues, steps: EditorStep[]) {
    const stepValidation = validateEditorSteps(steps);
    if (stepValidation) {
      onInvalidStep(stepValidation.stepClientKey);
      addToast({
        variant: "error",
        title: "Check workflow steps",
        description: stepValidation.message,
      });
      return;
    }

    const serializedSteps = steps.map((step, index) => toStepInput(step, index + 1));
    const scheduleCron =
      values.schedule_mode === "cron" ? values.schedule_cron.trim() || null : null;

    try {
      if (!initialWorkflow) {
        const created = await createWorkflow.mutateAsync({
          name: values.name.trim(),
          description: values.description.trim() || null,
          start_url: values.start_url.trim(),
          credential_id: values.credential_id || null,
          profile_id: values.profile_id || null,
          schedule_cron: scheduleCron,
          headed: values.headed,
          steps: serializedSteps,
        });
        addToast({
          variant: "success",
          title: "Workflow created",
          description: created.name,
        });
        navigate(`/workflows/${created.id}`, { replace: true });
        return;
      }

      await updateWorkflow.mutateAsync({
        id: initialWorkflow.id,
        data: {
          name: values.name.trim(),
          description: values.description.trim() || null,
          start_url: values.start_url.trim(),
          credential_id: values.credential_id || null,
          profile_id: values.profile_id || null,
          schedule_cron: scheduleCron,
          headed: values.headed,
        },
      });

      const savedResponse = await saveWorkflowSteps.mutateAsync({
        id: initialWorkflow.id,
        steps: serializedSteps,
      });

      onStepsSaved(savedResponse.steps.map(toEditorStep), values);
      addToast({
        variant: "success",
        title: "Workflow saved",
        description: values.name.trim(),
      });
    } catch (error) {
      addToast({
        variant: "error",
        title: "Couldn't save workflow",
        description: error instanceof Error ? error.message : "Please try again.",
      });
    }
  }

  async function triggerRunNow() {
    if (!initialWorkflow) {
      return;
    }
    try {
      const result = await runWorkflow.mutateAsync({ id: initialWorkflow.id });
      addToast({
        variant: "success",
        title: "Run queued",
        description: `${initialWorkflow.name} is queued to run.`,
        action: {
          label: "View run",
          onClick: () => navigate(`/runs/${result.run_id}`),
        },
      });
      navigate(`/runs/${result.run_id}`);
    } catch (error) {
      addToast({
        variant: "error",
        title: "Couldn't start run",
        description: error instanceof Error ? error.message : "Please try again.",
      });
    }
  }

  async function triggerResetBreaker() {
    if (!initialWorkflow) {
      return;
    }
    try {
      await resetBreaker.mutateAsync(initialWorkflow.id);
      addToast({
        variant: "success",
        title: "Circuit breaker reset",
        description: `${initialWorkflow.name} is active again.`,
      });
    } catch (error) {
      addToast({
        variant: "error",
        title: "Couldn't reset breaker",
        description: error instanceof Error ? error.message : "Please try again.",
      });
    }
  }

  return {
    isSaving,
    isRunning: runWorkflow.isPending,
    isResettingBreaker: resetBreaker.isPending,
    saveWorkflow,
    triggerRunNow,
    triggerResetBreaker,
  };
}
