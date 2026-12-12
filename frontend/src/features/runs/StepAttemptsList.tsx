import type { RunStepAttempt } from "../../api/types";

export type StepAttemptsListProps = {
  attempts: RunStepAttempt[];
};

export function StepAttemptsList({ attempts }: StepAttemptsListProps) {
  if (attempts.length === 0) {
    return <p className="text-sm text-fg-muted">No attempts recorded for this step.</p>;
  }
  return (
    <ol aria-label="Attempts" className="space-y-2">
      {attempts.map((attempt, index) => (
        <li
          // Attempts have no id; their order within the step is their identity.
          key={`${index}-${attempt.kind}`}
          className="flex flex-wrap items-baseline gap-x-3 rounded-md border border-border px-3 py-2 text-sm"
        >
          <span className="font-mono text-xs text-fg-subtle">{index + 1}</span>
          <span className="font-medium text-fg">{attempt.kind}</span>
          {attempt.selector ? (
            <code className="font-mono text-xs text-fg-muted">{attempt.selector}</code>
          ) : null}
          <span className="ml-auto text-fg-muted">{attempt.result}</span>
        </li>
      ))}
    </ol>
  );
}
