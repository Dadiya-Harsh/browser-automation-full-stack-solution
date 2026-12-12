import { useEffect, useState } from "react";
import { Outlet } from "react-router-dom";

import type { UserRead } from "../../api/types";
import { Drawer } from "../../components/Drawer";
import { SearchModal } from "./SearchModal";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";

export type AppShellProps = {
  title: string;
  user: UserRead;
};

export function AppShell({ title, user }: AppShellProps) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen(true);
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, []);

  return (
    <div className="flex min-h-screen bg-bg text-fg">
      <div className="hidden lg:block">
        <Sidebar />
      </div>

      <Drawer
        open={mobileMenuOpen}
        onClose={() => setMobileMenuOpen(false)}
        title="Navigation menu"
        side="left"
        hideHeader
        widthClass="w-[244px]"
      >
        <Sidebar onNavigate={() => setMobileMenuOpen(false)} />
      </Drawer>

      <div className="flex min-w-0 flex-1 p-2 lg:pl-0">
        <div className="flex min-w-0 flex-1 flex-col rounded-lg border border-border bg-panel">
          <TopBar
            title={title}
            user={user}
            onOpenSearch={() => setSearchOpen(true)}
            onOpenMobileMenu={() => setMobileMenuOpen(true)}
          />
          <main className="flex-1 overflow-x-hidden p-6">
            <Outlet />
          </main>
        </div>
      </div>

      <SearchModal open={searchOpen} onClose={() => setSearchOpen(false)} />
    </div>
  );
}
