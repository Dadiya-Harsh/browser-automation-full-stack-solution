import { Pause } from "lucide-react";

export type PausedBannerProps = {
  pauseReason: string | null;
  currentStep: number | null;
};

export function PausedBanner({ pauseReason, currentStep }: PausedBannerProps) {
  const stepText = currentStep !== null ? ` at step ${currentStep}` : "";
  return (
    <div
      role="status"
      className="flex items-start gap-3 rounded-lg border border-paused-border bg-paused-soft px-4 py-3 text-paused"
    >
      <Pause className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div>
        <p className="text-sm font-semibold">Run paused{stepText}</p>
        <p className="text-sm">{pauseReason ?? "The run needs a human to continue."}</p>
        <p className="text-sm">Take over the browser, finish the step yourself, then resume.</p>
      </div>
    </div>
  );
}
