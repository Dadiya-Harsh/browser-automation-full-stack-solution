import { Download } from "lucide-react";

import { runStepDomUrl, useRunStepPrunedDom } from "../../api/hooks/useRunSteps";
import type { RunStepDetail } from "../../api/types";
import { ErrorState } from "../../components/ErrorState";
import { Skeleton } from "../../components/Skeleton";

// Only failed or healed steps keep a pruned DOM, so a 404 means "none saved", not an error.
const NOT_FOUND_STATUS = 404;

export type StepPrunedDomTabProps = {
  step: RunStepDetail;
};

export function StepPrunedDomTab({ step }: StepPrunedDomTabProps) {
  const domQuery = useRunStepPrunedDom(step.id, true);

  return (
    <div className="space-y-3">
      {step.has_dom ? (
        // Raw DOM is never rendered inline: the backend serves it as an attachment.
        <a
          href={runStepDomUrl(step.id)}
          download
          className="inline-flex items-center gap-1.5 text-sm font-medium text-accent-text hover:underline focus-visible:outline-none focus-visible:underline"
        >
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          Download raw DOM
        </a>
      ) : null}

      {domQuery.isLoading ? <Skeleton className="h-32 w-full" /> : null}
      {domQuery.isError && domQuery.error.status === NOT_FOUND_STATUS ? (
        <p className="text-sm text-fg-muted">
          No pruned DOM was saved for this step. It is kept only for failed or healed steps.
        </p>
      ) : null}
      {domQuery.isError && domQuery.error.status !== NOT_FOUND_STATUS ? (
        <ErrorState
          title="Couldn't load pruned DOM"
          message={domQuery.error.message}
          code={domQuery.error.code}
          onRetry={() => void domQuery.refetch()}
        />
      ) : null}
      {domQuery.data ? (
        <>
          <p className="text-xs text-fg-muted">
            {domQuery.data.element_count} elements · about {domQuery.data.token_estimate} tokens
          </p>
          <pre
            aria-label="Pruned DOM"
            className="max-h-96 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-subtle p-3 font-mono text-xs text-fg"
          >
            {domQuery.data.lines.join("\n")}
          </pre>
        </>
      ) : null}
    </div>
  );
}
