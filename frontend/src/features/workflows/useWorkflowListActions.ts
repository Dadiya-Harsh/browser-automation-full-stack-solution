import { useState } from "react";
import { useNavigate } from "react-router-dom";

import { ApiError } from "../../api/client";
import {
  useDeleteWorkflow,
  useDuplicateWorkflow,
  useResetBreaker,
  useRunWorkflow,
  useUpdateWorkflow,
} from "../../api/hooks/useWorkflows";
import type { WorkflowRead } from "../../api/types";
import { useToast } from "../../context/ToastContext";

export function useWorkflowListActions() {
  const navigate = useNavigate();
  const { addToast } = useToast();

  const [deleteTarget, setDeleteTarget] = useState<WorkflowRead | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);
  const [resettingId, setResettingId] = useState<string | null>(null);

  const updateWorkflow = useUpdateWorkflow();
  const deleteWorkflow = useDeleteWorkflow();
  const duplicateWorkflow = useDuplicateWorkflow();
  const runWorkflow = useRunWorkflow();
  const resetBreaker = useResetBreaker();

  async function handleToggleActive(workflow: WorkflowRead, nextActive: boolean) {
    setTogglingId(workflow.id);
    try {
      await updateWorkflow.mutateAsync({ id: workflow.id, data: { is_active: nextActive } });
      addToast({
        variant: "success",
        title: nextActive ? "Workflow enabled" : "Workflow disabled",
        description: workflow.name,
      });
    } catch (error) {
      addToast({
        variant: "error",
        title: "Couldn't update workflow",
        description: error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setTogglingId(null);
    }
  }

  async function handleRunNow(workflow: WorkflowRead) {
    setRunningId(workflow.id);
    try {
      const response = await runWorkflow.mutateAsync({ id: workflow.id });
      addToast({
        variant: "success",
        title: "Run queued",
        description: `${workflow.name} is queued to run.`,
        action: {
          label: "View run",
          onClick: () => navigate(`/runs/${response.run_id}`),
        },
      });
      navigate(`/runs/${response.run_id}`);
    } catch (error) {
      addToast({
        variant: "error",
        title: "Couldn't start run",
        description: error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setRunningId(null);
    }
  }

  async function handleDuplicate(workflow: WorkflowRead) {
    setDuplicatingId(workflow.id);
    try {
      const copy = await duplicateWorkflow.mutateAsync({ id: workflow.id });
      addToast({
        variant: "success",
        title: "Workflow duplicated",
        description: copy.name,
        action: {
          label: "Open",
          onClick: () => navigate(`/workflows/${copy.id}`),
        },
      });
    } catch (error) {
      addToast({
        variant: "error",
        title: "Couldn't duplicate workflow",
        description: error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setDuplicatingId(null);
    }
  }

  async function handleResetBreaker(workflow: WorkflowRead) {
    setResettingId(workflow.id);
    try {
      await resetBreaker.mutateAsync(workflow.id);
      addToast({
        variant: "success",
        title: "Circuit breaker reset",
        description: `${workflow.name} is active again.`,
      });
    } catch (error) {
      addToast({
        variant: "error",
        title: "Couldn't reset breaker",
        description: error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setResettingId(null);
    }
  }

  async function handleConfirmDelete(onDeleted?: () => void) {
    if (!deleteTarget) {
      return;
    }
    setDeleteError(null);
    try {
      await deleteWorkflow.mutateAsync(deleteTarget.id);
      const deletedName = deleteTarget.name;
      setDeleteTarget(null);
      onDeleted?.();
      addToast({
        variant: "success",
        title: "Workflow deleted",
        description: deletedName,
      });
    } catch (error) {
      const message =
        error instanceof ApiError && error.status === 409
          ? error.message || "Cannot delete this workflow while a run is active or paused."
          : error instanceof Error
            ? error.message
            : "Couldn't delete workflow.";
      setDeleteError(message);
      addToast({
        variant: "error",
        title: "Couldn't delete workflow",
        description: message,
      });
    }
  }

  function openDeleteModal(workflow: WorkflowRead) {
    setDeleteError(null);
    setDeleteTarget(workflow);
  }

  function closeDeleteModal() {
    setDeleteError(null);
    setDeleteTarget(null);
  }

  return {
    deleteTarget,
    deleteError,
    isDeleting: deleteWorkflow.isPending,
    runningId,
    togglingId,
    duplicatingId,
    resettingId,
    handleToggleActive,
    handleRunNow,
    handleDuplicate,
    handleResetBreaker,
    handleConfirmDelete,
    openDeleteModal,
    closeDeleteModal,
  };
}
