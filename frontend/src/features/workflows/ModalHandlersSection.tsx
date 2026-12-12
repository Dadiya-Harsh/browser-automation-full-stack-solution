import { ShieldCheck } from "lucide-react";
import { Link } from "react-router-dom";

import type { ModalHandler } from "../../api/types";
import { Card } from "../../components/Card";
import { formatTimestamp } from "../../lib/formatters";

export type ModalHandlersSectionProps = {
  handlers: ModalHandler[];
};

export function ModalHandlersSection({ handlers }: ModalHandlersSectionProps) {
  if (handlers.length === 0) {
    return null;
  }

  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-healed" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-fg">Learned modal handlers</h2>
          <span className="rounded-full border border-border bg-subtle px-2 py-0.5 text-xs text-fg-muted">
            {handlers.length}
          </span>
        </div>
        <p className="text-xs text-fg-subtle">
          Read-only. Roll back a modal heal in{" "}
          <Link to="/heals" className="text-accent-text hover:underline">
            Heal History
          </Link>{" "}
          to remove one.
        </p>
      </div>

      <ul className="mt-3 divide-y divide-border">
        {handlers.map((handler) => (
          <li
            key={handler.id}
            className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs first:pt-0 last:pb-0"
          >
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-fg-subtle">Detect:</span>
                <code className="rounded bg-subtle px-1.5 py-0.5 font-mono text-fg">
                  {handler.detect_selector}
                </code>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-fg-subtle">Close:</span>
                <code className="rounded bg-subtle px-1.5 py-0.5 font-mono text-fg">
                  {handler.close_selector}
                </code>
              </div>
            </div>
            <span className="text-fg-subtle">{formatTimestamp(handler.created_at)}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
