import { Undo2 } from "lucide-react";
import { useState } from "react";

import type { HealRead } from "../../api/types";
import { Button } from "../../components/Button";
import { ConfirmDeleteModal } from "../../components/ConfirmDeleteModal";
import { StatusBadge } from "../../components/StatusBadge";
import { formatPercent } from "../../lib/formatters";

export type HealDiffPanelProps = {
  heal: HealRead;
  onRollback?: () => void;
  rollbackPending?: boolean;
};

function SelectorBox({
  title,
  selector,
  tone,
}: {
  title: string;
  selector: string | null;
  tone: "old" | "new";
}) {
  const boxClass =
    tone === "old"
      ? "border-failed-border bg-failed-soft text-failed"
      : "border-success-border bg-success-soft text-success";
  const textClass = tone === "old" ? "line-through" : "";
  return (
    <section aria-label={title} className={`rounded-md border px-3 py-2 ${boxClass}`}>
      <h4 className="text-xs font-medium">{title}</h4>
      <code className={`mt-1 block break-all font-mono text-sm ${textClass}`}>
        {selector ?? "—"}
      </code>
    </section>
  );
}

export function HealDiffPanel({ heal, onRollback, rollbackPending = false }: HealDiffPanelProps) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const tokens =
    heal.prompt_tokens !== null && heal.completion_tokens !== null
      ? `${heal.prompt_tokens} in · ${heal.completion_tokens} out`
      : "—";
  const canRollback = onRollback !== undefined && heal.verified && !heal.rolled_back;
  const confirmRollback = () => {
    setConfirmOpen(false);
    onRollback?.();
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectorBox title="Old selector" selector={heal.old_selector} tone="old" />
        <SelectorBox title="New selector" selector={heal.new_selector} tone="new" />
      </div>

      <div>
        <div className="flex items-center gap-2">
          <h4 className="text-sm font-semibold text-fg">Why the AI chose this</h4>
          <StatusBadge
            status={heal.verified ? "verified" : "rejected"}
            label={heal.rolled_back ? "Rolled back" : undefined}
          />
        </div>
        <p className="mt-1 text-sm text-fg-muted">{heal.reason ?? "No reason recorded."}</p>
        {heal.rejected_reason ? (
          <p className="mt-1 text-sm text-failed">Rejected: {heal.rejected_reason}</p>
        ) : null}
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        <dt className="text-fg-muted">Confidence</dt>
        <dd className="font-mono text-fg">{formatPercent(heal.confidence)}</dd>
        <dt className="text-fg-muted">Provider</dt>
        <dd className="text-fg">{heal.provider ?? "—"}</dd>
        <dt className="text-fg-muted">Model</dt>
        <dd className="font-mono text-fg">{heal.model ?? "—"}</dd>
        <dt className="text-fg-muted">Tokens</dt>
        <dd className="text-fg">{tokens}</dd>
      </dl>

      {canRollback ? (
        <div className="flex items-center justify-between gap-3 rounded-md bg-subtle px-3 py-2.5">
          <p className="text-sm text-fg-muted">
            Rolling back restores the old selector for future runs.
          </p>
          <Button
            variant="danger"
            leftIcon={<Undo2 className="h-3.5 w-3.5" aria-hidden="true" />}
            loading={rollbackPending}
            onClick={() => setConfirmOpen(true)}
          >
            Roll back
          </Button>
        </div>
      ) : null}
      <ConfirmDeleteModal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Roll back this heal?"
        description="The old selector is restored for future runs, so the step may need healing again."
        confirmLabel="Roll back"
        onConfirm={confirmRollback}
        onConfirmForce={confirmRollback}
        isPending={rollbackPending}
      />
    </div>
  );
}
