import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";

import { DATA_ATTR_PREFIX, PORTAL_GLOBAL_NAME } from "../config";
import { initialSettings, saveSettings, TOGGLE_NAMES, type PortalSettings } from "../lib/settings";

type PortalSettingsValue = {
  settings: PortalSettings;
  update: (patch: Partial<PortalSettings>) => void;
};

declare global {
  interface Window {
    // Read-only snapshot for e2e tests and the worker; never used by portal code.
    __portal?: Readonly<PortalSettings>;
  }
}

const PortalSettingsContext = createContext<PortalSettingsValue | null>(null);

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

// Hooks go on <html>, outside #root, so they cannot collide with any form selector.
function publish(settings: PortalSettings): void {
  const root = document.documentElement;
  root.setAttribute(`${DATA_ATTR_PREFIX}version`, settings.version);
  for (const name of TOGGLE_NAMES) {
    root.setAttribute(`${DATA_ATTR_PREFIX}${kebab(name)}`, String(settings[name]));
  }
  window[PORTAL_GLOBAL_NAME] = { ...settings };
}

export function PortalSettingsProvider({ children }: { children: ReactNode }) {
  const location = useLocation();
  // Read once per page load; later navigations do not re-apply the query string.
  const [settings, setSettings] = useState(() => initialSettings(location.search));

  useEffect(() => publish(settings), [settings]);

  function update(patch: Partial<PortalSettings>) {
    const next = { ...settings, ...patch };
    saveSettings(next);
    setSettings(next);
  }

  return <PortalSettingsContext.Provider value={{ settings, update }}>{children}</PortalSettingsContext.Provider>;
}

export function usePortalSettings(): PortalSettingsValue {
  const value = useContext(PortalSettingsContext);
  if (value === null) throw new Error("usePortalSettings must be used inside PortalSettingsProvider");
  return value;
}
