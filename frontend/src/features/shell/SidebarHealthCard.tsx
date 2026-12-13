import type { ExtensionStatusRead, HealthRead } from "../../api/types";
import { cn } from "../../lib/cn";

export type SidebarHealthCardProps = {
  health: HealthRead | undefined;
  isError?: boolean;
  extension?: ExtensionStatusRead;
  isExtensionError?: boolean;
};

export function SidebarHealthCard({
  health,
  isError = false,
  extension,
  isExtensionError = false,
}: SidebarHealthCardProps) {
  const extensionLabel = isExtensionError
    ? "Extension status unavailable"
    : extension === undefined
      ? "Checking extension..."
      : extension.connected
        ? "Extension connected"
        : "Extension not connected";

  const workerAlive = health?.worker.alive ?? false;
  const aiHealthy =
    health !== undefined &&
    (health.ai_providers.groq === "configured" ||
      health.ai_providers.gemini === "configured");

  const workerLabel = isError
    ? "Worker unreachable"
    : health === undefined
      ? "Checking worker..."
      : workerAlive
        ? "Worker online"
        : "Worker offline";

  const aiLabel = isError
    ? "AI status unavailable"
    : health === undefined
      ? "Checking AI providers..."
      : aiHealthy
        ? "AI providers healthy"
        : "AI providers unconfigured";

  return (
    <div className="rounded-md border border-border bg-panel px-3 py-2.5 text-xs text-fg-muted">
      <div className="flex items-center gap-2">
        <span
          className={cn(
            "h-2 w-2 shrink-0 rounded-full",
            isError
              ? "bg-failed"
              : health === undefined
                ? "bg-border-strong"
                : workerAlive
                  ? "bg-success"
                  : "bg-failed",
          )}
          aria-hidden="true"
        />
        <span>{workerLabel}</span>
      </div>
      <div className="mt-1.5 flex items-center gap-2">
        <span
          className={cn(
            "h-2 w-2 shrink-0 rounded-full",
            isExtensionError || extension === undefined
              ? "bg-border-strong"
              : extension.connected
                ? "bg-success"
                : "bg-paused",
          )}
          aria-hidden="true"
        />
        <span>{extensionLabel}</span>
      </div>
      <div className="mt-1.5 flex items-center gap-2">
        <span
          className={cn(
            "h-2 w-2 shrink-0 rounded-full",
            isError
              ? "bg-paused"
              : health === undefined
                ? "bg-border-strong"
                : aiHealthy
                  ? "bg-success"
                  : "bg-paused",
          )}
          aria-hidden="true"
        />
        <span>{aiLabel}</span>
      </div>
    </div>
  );
}
