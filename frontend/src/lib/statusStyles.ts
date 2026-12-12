import type { DocStatus, RunStatus, StepStatus } from "../api/types";

export type BadgeStatus =
  | RunStatus
  | StepStatus
  | DocStatus
  | "verified"
  | "rejected"
  | "waiting"
  | "breaker_tripped";

export type StatusStyle = {
  label: string;
  classes: string;
  icon:
    | "check"
    | "x"
    | "sparkles"
    | "pause"
    | "loader"
    | "clock"
    | "arrow-right"
    | "hourglass"
    | "alert-triangle"
    | "slash";
  pulse?: boolean;
};

export const statusStyles: Record<BadgeStatus, StatusStyle> = {
  success: {
    label: "Success",
    classes: "bg-success-soft text-success border-success-border",
    icon: "check",
  },
  passed: {
    label: "Passed",
    classes: "bg-success-soft text-success border-success-border",
    icon: "check",
  },
  done: {
    label: "Done",
    classes: "bg-success-soft text-success border-success-border",
    icon: "check",
  },
  verified: {
    label: "Verified",
    classes: "bg-success-soft text-success border-success-border",
    icon: "check",
  },
  failed: {
    label: "Failed",
    classes: "bg-failed-soft text-failed border-failed-border",
    icon: "x",
  },
  rejected: {
    label: "Rejected",
    classes: "bg-failed-soft text-failed border-failed-border",
    icon: "x",
  },
  healed: {
    label: "Healed",
    classes: "bg-healed-soft text-healed border-healed-border",
    icon: "sparkles",
  },
  paused: {
    label: "Paused",
    classes: "bg-paused-soft text-paused border-paused-border",
    icon: "pause",
  },
  waiting: {
    label: "Waiting",
    classes: "bg-paused-soft text-paused border-paused-border",
    icon: "hourglass",
  },
  breaker_tripped: {
    label: "Disabled by circuit breaker",
    classes: "bg-paused-soft text-paused border-paused-border",
    icon: "alert-triangle",
  },
  running: {
    label: "Running",
    classes: "bg-subtle text-fg-muted border-border",
    icon: "loader",
    pulse: true,
  },
  processing: {
    label: "Processing",
    classes: "bg-subtle text-fg-muted border-border",
    icon: "loader",
    pulse: true,
  },
  queued: {
    label: "Queued",
    classes: "bg-subtle text-fg-muted border-border",
    icon: "clock",
  },
  uploaded: {
    label: "Uploaded",
    classes: "bg-subtle text-fg-muted border-border",
    icon: "clock",
  },
  pending: {
    label: "Pending",
    classes: "bg-subtle text-fg-muted border-border",
    icon: "clock",
  },
  skipped: {
    label: "Skipped",
    classes: "bg-subtle text-fg-muted border-border",
    icon: "arrow-right",
  },
  cancelled: {
    label: "Cancelled",
    classes: "bg-subtle text-fg-muted border-border",
    icon: "slash",
  },
};
