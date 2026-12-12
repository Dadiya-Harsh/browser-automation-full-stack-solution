import { useRollbackHeal } from "../../api/hooks/useHeals";
import { ApiError } from "../../api/client";
import { useToast } from "../../context/ToastContext";

const HTTP_CONFLICT = 409;

export function useRollbackAction(onDone?: () => void) {
  const rollback = useRollbackHeal();
  const { addToast } = useToast();

  function run(healId: string) {
    rollback.mutate(healId, {
      onSuccess: () => {
        addToast({ variant: "success", title: "Heal rolled back" });
        onDone?.();
      },
      onError: (error) => {
        const isConflict = error instanceof ApiError && error.status === HTTP_CONFLICT;
        addToast({
          variant: "error",
          title: isConflict ? "Can't roll back: step changed since this heal" : "Rollback failed",
          description: isConflict
            ? "A newer heal exists for this step. Roll back that one first."
            : error.message,
        });
      },
    });
  }

  return { run, isPending: rollback.isPending };
}
