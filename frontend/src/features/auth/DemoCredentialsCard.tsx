import { Info } from "lucide-react";

import { Button } from "../../components/Button";

export type DemoCredentialsCardProps = {
  email: string;
  password: string;
  onFill: () => void;
};

export function DemoCredentialsCard({ email, password, onFill }: DemoCredentialsCardProps) {
  return (
    <div className="rounded-lg border border-dashed border-border bg-subtle/60 p-4">
      <div className="flex items-center gap-2 text-xs font-medium text-fg-muted">
        <Info className="h-3.5 w-3.5 shrink-0 text-fg-subtle" aria-hidden="true" />
        <span>Demo account for reviewers</span>
      </div>
      <dl className="mt-2.5 grid grid-cols-[72px_1fr] gap-y-1 text-xs">
        <dt className="text-fg-subtle">Email</dt>
        <dd className="font-mono text-fg">{email}</dd>
        <dt className="text-fg-subtle">Password</dt>
        <dd className="font-mono text-fg">{password}</dd>
      </dl>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        onClick={onFill}
        className="mt-3"
      >
        Fill demo credentials
      </Button>
    </div>
  );
}
