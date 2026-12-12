const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;

export function formatShortId(id: string): string {
  return `#${id.slice(0, 6).toUpperCase()}`;
}

export function formatDuration(durationMs: number | null | undefined): string {
  if (durationMs === null || durationMs === undefined || durationMs < 0) {
    return "—";
  }
  const totalSeconds = Math.round(durationMs / MS_PER_SECOND);
  if (totalSeconds < SECONDS_PER_MINUTE) {
    return `0:${String(totalSeconds).padStart(2, "0")}`;
  }
  const minutes = Math.floor(totalSeconds / SECONDS_PER_MINUTE);
  const seconds = totalSeconds % SECONDS_PER_MINUTE;
  if (minutes < MINUTES_PER_HOUR) {
    return `${minutes}:${String(seconds).padStart(2, "0")}`;
  }
  const hours = Math.floor(minutes / MINUTES_PER_HOUR);
  const remMinutes = minutes % MINUTES_PER_HOUR;
  return `${hours}h ${remMinutes}m`;
}

export function formatTimeAgo(iso: string | null | undefined, nowMs: number = Date.now()): string {
  if (!iso) {
    return "—";
  }
  const targetMs = Date.parse(iso);
  if (Number.isNaN(targetMs)) {
    return "—";
  }
  const diffSeconds = Math.max(0, Math.floor((nowMs - targetMs) / MS_PER_SECOND));
  if (diffSeconds < SECONDS_PER_MINUTE) {
    return "just now";
  }
  const diffMinutes = Math.floor(diffSeconds / SECONDS_PER_MINUTE);
  if (diffMinutes < MINUTES_PER_HOUR) {
    return `${diffMinutes} min ago`;
  }
  const diffHours = Math.floor(diffMinutes / MINUTES_PER_HOUR);
  if (diffHours < HOURS_PER_DAY) {
    return `${diffHours} h ago`;
  }
  const diffDays = Math.floor(diffHours / HOURS_PER_DAY);
  return `${diffDays} d ago`;
}

export function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) {
    return "—";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "—";
  }
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb.toFixed(1)} KB`;
  }
  const mb = kb / 1024;
  return `${mb.toFixed(1)} MB`;
}

export function formatPercent(ratio: number | null | undefined): string {
  if (ratio === null || ratio === undefined || Number.isNaN(ratio)) {
    return "—";
  }
  return `${Math.round(ratio * 100)}%`;
}

export function getInitials(email: string): string {
  const local = email.split("@")[0] ?? email;
  const parts = local.split(/[._-]+/).filter(Boolean);
  if (parts.length >= 2) {
    const first = parts[0]?.[0] ?? "";
    const second = parts[1]?.[0] ?? "";
    return `${first}${second}`.toUpperCase();
  }
  return local.slice(0, 2).toUpperCase() || "U";
}
