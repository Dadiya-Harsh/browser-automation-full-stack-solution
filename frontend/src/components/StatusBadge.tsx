import {
  AlertTriangle,
  ArrowRight,
  Check,
  Clock,
  Hourglass,
  Loader2,
  Pause,
  Slash,
  Sparkles,
  X,
} from "lucide-react";

import { cn } from "../lib/cn";
import { statusStyles, type BadgeStatus, type StatusStyle } from "../lib/statusStyles";

export type StatusBadgeProps = {
  status: BadgeStatus;
  label?: string;
  className?: string;
};

function renderStatusIcon(icon: StatusStyle["icon"], pulse?: boolean) {
  const iconClass = cn("h-3 w-3 shrink-0", pulse && "animate-spin");
  switch (icon) {
    case "check":
      return <Check className={iconClass} aria-hidden="true" />;
    case "x":
      return <X className={iconClass} aria-hidden="true" />;
    case "sparkles":
      return <Sparkles className={iconClass} aria-hidden="true" />;
    case "pause":
      return <Pause className={iconClass} aria-hidden="true" />;
    case "loader":
      return <Loader2 className={iconClass} aria-hidden="true" />;
    case "clock":
      return <Clock className={iconClass} aria-hidden="true" />;
    case "arrow-right":
      return <ArrowRight className={iconClass} aria-hidden="true" />;
    case "hourglass":
      return <Hourglass className={iconClass} aria-hidden="true" />;
    case "alert-triangle":
      return <AlertTriangle className={iconClass} aria-hidden="true" />;
    case "slash":
      return <Slash className={iconClass} aria-hidden="true" />;
  }
}

export function StatusBadge({ status, label, className }: StatusBadgeProps) {
  const style = statusStyles[status];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap",
        style.classes,
        className,
      )}
    >
      {renderStatusIcon(style.icon, style.pulse)}
      <span>{label ?? style.label}</span>
    </span>
  );
}
