import {
  FileText,
  GitBranch,
  KeyRound,
  LayoutGrid,
  PlayCircle,
  Puzzle,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { NavLink } from "react-router-dom";

import { useExtensionStatus } from "../../api/hooks/useExtensionStatus";
import { useHealth } from "../../api/hooks/useHealth";
import { usePausedRunsCount } from "../../api/hooks/useOverview";
import { cn } from "../../lib/cn";
import { WORKSPACE_NAME } from "../../lib/workspace";
import { SidebarHealthCard } from "./SidebarHealthCard";

type NavItem = {
  to: string;
  label: string;
  icon: typeof LayoutGrid;
  end?: boolean;
  badgeCount?: number;
};

export type SidebarProps = {
  onNavigate?: () => void;
};

export function Sidebar({ onNavigate }: SidebarProps) {
  const { data: pausedCount = 0 } = usePausedRunsCount();
  const { data: health, isError: isHealthError } = useHealth();
  const { data: extension, isError: isExtensionError } = useExtensionStatus();

  const primaryItems: NavItem[] = [
    { to: "/", label: "Overview", icon: LayoutGrid, end: true },
    { to: "/workflows", label: "Workflows", icon: GitBranch },
    { to: "/runs", label: "Runs", icon: PlayCircle, badgeCount: pausedCount },
    { to: "/data", label: "Profiles & Documents", icon: FileText },
    { to: "/credentials", label: "Credentials", icon: KeyRound },
    { to: "/heals", label: "Heal History", icon: Sparkles },
    { to: "/extension", label: "Extension", icon: Puzzle },
  ];

  return (
    <aside
      aria-label="Primary navigation"
      className="flex h-full w-[232px] shrink-0 flex-col justify-between px-3 py-4"
    >
      <div>
        <div className="flex items-center gap-2.5 px-2 pb-5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-fg text-bg">
            <svg viewBox="0 0 20 20" fill="none" className="h-4 w-4" aria-hidden="true">
              <path
                d="M4 6h12M4 10h8M4 14h5M13 13l1.75 1.75L18 11.5"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <div className="min-w-0">
            <p className="truncate text-base font-semibold text-fg">AutoFill Agent</p>
            <p className="truncate text-xs text-fg-subtle">{WORKSPACE_NAME}</p>
          </div>
        </div>

        <nav className="space-y-0.5">
          {primaryItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                onClick={onNavigate}
                className={({ isActive }) =>
                  cn(
                    "flex items-center justify-between rounded px-2.5 py-2 text-sm transition-colors",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
                    isActive
                      ? "bg-subtle font-medium text-fg"
                      : "text-fg-muted hover:bg-subtle/60 hover:text-fg",
                  )
                }
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4 shrink-0" strokeWidth={1.6} aria-hidden="true" />
                  <span>{item.label}</span>
                </span>
                {item.badgeCount !== undefined && item.badgeCount > 0 ? (
                  <span
                    aria-label={`${item.badgeCount} paused runs`}
                    className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full border border-paused-border bg-paused-soft px-1.5 text-xs font-medium text-paused"
                  >
                    {item.badgeCount}
                  </span>
                ) : null}
              </NavLink>
            );
          })}
        </nav>

        <div className="my-3 border-t border-border" />

        <NavLink
          to="/settings"
          onClick={onNavigate}
          className={({ isActive }) =>
            cn(
              "flex items-center gap-2.5 rounded px-2.5 py-2 text-sm transition-colors",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
              isActive
                ? "bg-subtle font-medium text-fg"
                : "text-fg-muted hover:bg-subtle/60 hover:text-fg",
            )
          }
        >
          <SlidersHorizontal className="h-4 w-4 shrink-0" strokeWidth={1.6} aria-hidden="true" />
          <span>Settings</span>
        </NavLink>
      </div>

      <SidebarHealthCard
        health={health}
        isError={isHealthError}
        extension={extension}
        isExtensionError={isExtensionError}
      />
    </aside>
  );
}
