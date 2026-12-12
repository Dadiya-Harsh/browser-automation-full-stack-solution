import { Check, X } from "lucide-react";

import { cn } from "../../lib/cn";

export type PermissionListProps = {
  heading: string;
  items: string[];
  allowed: boolean;
};

export function PermissionList({ heading, items, allowed }: PermissionListProps) {
  const Icon = allowed ? Check : X;
  return (
    <section>
      <h2 className="text-xs font-semibold uppercase tracking-wide text-fg-muted">{heading}</h2>
      <ul className="mt-2 space-y-2">
        {items.map((item) => (
          <li key={item} className="flex items-center gap-3 text-sm text-fg">
            <span
              className={cn(
                "flex h-6 w-6 shrink-0 items-center justify-center rounded-full",
                allowed ? "bg-success-soft text-success" : "bg-failed-soft text-failed",
              )}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            {item}
          </li>
        ))}
      </ul>
    </section>
  );
}
