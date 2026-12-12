import { useState } from "react";

import { ApiError } from "../api/client";
import { useToast } from "../context/ToastContext";

type UseDeleteWithForceOptions<T extends { id: string }> = {
  mutateAsync: (input: { id: string; force?: boolean }) => Promise<void>;
  isPending: boolean;
  resourceLabel: string;
  getItemName: (item: T) => string;
  onDeleted?: (item: T) => void;
};

export function useDeleteWithForce<T extends { id: string }>({
  mutateAsync,
  isPending,
  resourceLabel,
  getItemName,
  onDeleted,
}: UseDeleteWithForceOptions<T>) {
  const { addToast } = useToast();
  const [deleteTarget, setDeleteTarget] = useState<T | null>(null);
  const [conflictMessage, setConflictMessage] = useState<string | null>(null);

  function openDeleteConfirm(item: T) {
    setDeleteTarget(item);
    setConflictMessage(null);
  }

  function closeDeleteConfirm() {
    if (isPending) {
      return;
    }
    setDeleteTarget(null);
    setConflictMessage(null);
  }

  async function handleDelete(force: boolean) {
    if (!deleteTarget) {
      return;
    }
    const target = deleteTarget;
    const itemName = getItemName(target);
    try {
      await mutateAsync({ id: target.id, force });
      addToast({
        variant: "success",
        title: `${resourceLabel} deleted`,
        description: `${itemName} was removed.`,
      });
      setDeleteTarget(null);
      setConflictMessage(null);
      onDeleted?.(target);
    } catch (error) {
      if (!force && error instanceof ApiError && error.status === 409) {
        setConflictMessage(error.message);
        return;
      }
      addToast({
        variant: "error",
        title: `Couldn't delete ${resourceLabel.toLowerCase()}`,
        description: error instanceof Error ? error.message : "Please try again.",
      });
    }
  }

  return {
    deleteTarget,
    conflictMessage,
    openDeleteConfirm,
    closeDeleteConfirm,
    handleDelete,
  };
}
