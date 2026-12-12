import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, LogOut, Menu, Moon, Search, Sun } from "lucide-react";
import { useNavigate } from "react-router-dom";

import { ApiError } from "../../api/client";
import { useLogout } from "../../api/hooks/useAuth";
import { queryKeys } from "../../api/queryKeys";
import type { UserRead } from "../../api/types";
import { useTheme } from "../../context/ThemeContext";
import { useToast } from "../../context/ToastContext";
import { getInitials } from "../../lib/formatters";

export type TopBarProps = {
  title: string;
  user: UserRead;
  onOpenSearch: () => void;
  onOpenMobileMenu: () => void;
};

export function TopBar({ title, user, onOpenSearch, onOpenMobileMenu }: TopBarProps) {
  const { theme, toggleTheme } = useTheme();
  const { addToast } = useToast();
  const queryClient = useQueryClient();
  const logout = useLogout();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) {
      return;
    }
    function handleOutsideClick(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    }
    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [menuOpen]);

  async function handleLogout() {
    setMenuOpen(false);
    try {
      await logout.mutateAsync();
      navigate("/login", { replace: true });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        queryClient.clear();
        queryClient.setQueryData(queryKeys.auth.me, null);
        navigate("/login", { replace: true });
        return;
      }
      addToast({
        variant: "error",
        title: "Couldn't sign out",
        description: error instanceof Error ? error.message : "Please try again.",
      });
    }
  }

  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-border px-6">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="rounded p-1.5 text-fg-muted hover:bg-subtle hover:text-fg lg:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <Menu className="h-4 w-4" aria-hidden="true" />
        </button>
        <h1 className="text-lg font-semibold text-fg">{title}</h1>
      </div>

      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={onOpenSearch}
          className="hidden h-8 w-56 items-center justify-between rounded border border-border bg-bg px-2.5 text-xs text-fg-subtle transition-colors hover:border-border-strong hover:text-fg-muted sm:inline-flex focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <span className="flex items-center gap-2 truncate">
            <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">Search runs, workflows...</span>
          </span>
          <kbd className="rounded border border-border bg-panel px-1.5 font-mono text-xs text-fg-subtle">
            Ctrl K
          </kbd>
        </button>

        <button
          type="button"
          onClick={toggleTheme}
          aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          className="flex h-8 w-8 items-center justify-center rounded border border-border bg-panel text-fg-muted transition-colors hover:bg-subtle hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          {theme === "dark" ? (
            <Sun className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Moon className="h-4 w-4" aria-hidden="true" />
          )}
        </button>

        <div ref={menuRef} className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            className="flex h-8 items-center gap-2 rounded px-2 text-sm text-fg transition-colors hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-subtle text-xs font-semibold text-fg-muted">
              {getInitials(user.email)}
            </span>
            <span className="hidden max-w-[160px] truncate font-medium sm:inline">
              {user.email}
            </span>
            <ChevronDown className="h-3.5 w-3.5 text-fg-subtle" aria-hidden="true" />
          </button>

          {menuOpen ? (
            <div
              role="menu"
              className="absolute right-0 z-40 mt-1.5 w-52 rounded-md border border-border bg-panel py-1 shadow-toast"
            >
              <div className="border-b border-border px-3 py-2">
                <p className="truncate text-sm font-medium text-fg">{user.email}</p>
                <p className="text-xs capitalize text-fg-subtle">{user.role}</p>
              </div>
              <button
                type="button"
                role="menuitem"
                onClick={handleLogout}
                disabled={logout.isPending}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-fg hover:bg-subtle focus-visible:outline-none focus-visible:bg-subtle"
              >
                <LogOut className="h-3.5 w-3.5 text-fg-muted" aria-hidden="true" />
                <span>Sign out</span>
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </header>
  );
}
