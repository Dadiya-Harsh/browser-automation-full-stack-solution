import { useState } from "react";

import { runStepScreenshotUrl, useRunStepDetail } from "../../api/hooks/useRunSteps";
import type { RunStepDetail } from "../../api/types";
import { ErrorState } from "../../components/ErrorState";
import { Skeleton } from "../../components/Skeleton";
import { StatusBadge } from "../../components/StatusBadge";
import { Tabs, type TabItem } from "../../components/Tabs";
import { HealDiffPanel } from "../heals/HealDiffPanel";
import { useRollbackAction } from "../heals/useRollbackAction";
import { StepAttemptsList } from "./StepAttemptsList";
import { StepPrunedDomTab } from "./StepPrunedDomTab";

type StepTab = "overview" | "screenshot" | "heal" | "dom" | "error";

export type StepDetailProps = {
  stepId: string;
  runActive?: boolean;
};

function OverviewTab({ step }: { step: RunStepDetail }) {
  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-[8rem_1fr] gap-y-1.5 text-sm">
        <dt className="text-fg-muted">Selector used</dt>
        <dd className="font-mono text-fg">{step.used_selector ?? "—"}</dd>
        <dt className="text-fg-muted">Value</dt>
        <dd className="font-mono text-fg">{step.value_preview ?? "—"}</dd>
        <dt className="text-fg-muted">Page</dt>
        <dd className="break-all text-fg">{step.page_url ?? "—"}</dd>
      </dl>
      <StepAttemptsList attempts={step.attempts} />
    </div>
  );
}

function ScreenshotTab({ step }: { step: RunStepDetail }) {
  if (!step.has_screenshot) {
    return <p className="text-sm text-fg-muted">No screenshot was captured for this step.</p>;
  }
  return (
    <img
      src={runStepScreenshotUrl(step.id)}
      alt={`Screenshot of step ${step.order}`}
      className="max-w-full rounded-md border border-border"
    />
  );
}

function HealTab({ step }: { step: RunStepDetail }) {
  const rollback = useRollbackAction();
  if (!step.heal) {
    return <p className="text-sm text-fg-muted">This step was not healed.</p>;
  }
  const healId = step.heal.id;
  return (
    <HealDiffPanel
      heal={step.heal}
      rollbackPending={rollback.isPending}
      onRollback={() => rollback.run(healId)}
    />
  );
}

function ErrorTab({ step }: { step: RunStepDetail }) {
  const message = step.error_detail ?? step.error;
  if (!message) {
    return <p className="text-sm text-fg-muted">No error recorded for this step.</p>;
  }
  return (
    <pre className="whitespace-pre-wrap break-words rounded-md border border-failed-border bg-failed-soft p-3 font-mono text-xs text-failed">
      {message}
    </pre>
  );
}

export function StepDetail({ stepId, runActive = false }: StepDetailProps) {
  const [tab, setTab] = useState<StepTab>("overview");
  const stepQuery = useRunStepDetail(stepId, runActive);

  if (stepQuery.isLoading) {
    return <Skeleton className="h-64 w-full" />;
  }
  if (stepQuery.isError || !stepQuery.data) {
    return (
      <ErrorState
        title="Couldn't load step"
        message={stepQuery.error?.message ?? "Step not found."}
        code={stepQuery.error?.code}
        onRetry={() => void stepQuery.refetch()}
      />
    );
  }

  const step = stepQuery.data;
  const tabs: TabItem<StepTab>[] = [
    { id: "overview", label: "Overview" },
    { id: "screenshot", label: "Screenshot" },
    ...(step.heal ? [{ id: "heal" as const, label: "Heal diff" }] : []),
    { id: "dom", label: "Pruned DOM" },
    { id: "error", label: "Error" },
  ];
  const activeTab = tabs.some((item) => item.id === tab) ? tab : "overview";

  return (
    <section aria-label="Step detail" className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-xs text-fg-subtle">Step {String(step.order).padStart(2, "0")}</span>
        <h3 className="text-base font-semibold text-fg">
          {step.action} · {step.intent ?? "—"}
        </h3>
        <StatusBadge status={step.status} />
      </div>
      <Tabs items={tabs} activeId={activeTab} onChange={setTab} />
      <div role="tabpanel">
        {activeTab === "overview" ? <OverviewTab step={step} /> : null}
        {activeTab === "screenshot" ? <ScreenshotTab step={step} /> : null}
        {activeTab === "heal" ? <HealTab step={step} /> : null}
        {activeTab === "dom" ? <StepPrunedDomTab step={step} /> : null}
        {activeTab === "error" ? <ErrorTab step={step} /> : null}
      </div>
    </section>
  );
}
