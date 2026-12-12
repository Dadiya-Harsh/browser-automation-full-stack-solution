import { Check } from "lucide-react";

import { Card } from "../../components/Card";

export function ConnectDoneCard() {
  return (
    <Card className="w-full max-w-[480px] px-6 py-10 text-center">
      <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-success-border bg-success-soft text-success">
        <Check className="h-6 w-6" aria-hidden="true" />
      </span>
      <div role="status" aria-live="polite">
        <h1 className="mt-5 text-xl font-semibold text-fg">Connected. You can close this tab.</h1>
        <p className="mt-2 text-sm text-fg-muted">
          Open a form page and click the AutoFill Agent icon to fill it from a profile.
        </p>
      </div>
    </Card>
  );
}
