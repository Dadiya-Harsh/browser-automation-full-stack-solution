import {
  DEFAULT_TOGGLES,
  DEFAULT_VERSION,
  PORTAL_VERSIONS,
  QUERY_OFF,
  QUERY_ON,
  QUERY_PARAMS,
  STORAGE_KEY_SETTINGS,
  type PortalVersion,
} from "../config";

export type ToggleName = keyof typeof DEFAULT_TOGGLES;
export type PortalSettings = { version: PortalVersion } & Record<ToggleName, boolean>;

export const TOGGLE_NAMES = Object.keys(DEFAULT_TOGGLES) as ToggleName[];

export const DEFAULT_SETTINGS: PortalSettings = { version: DEFAULT_VERSION, ...DEFAULT_TOGGLES };

function isVersion(value: unknown): value is PortalVersion {
  return (PORTAL_VERSIONS as readonly unknown[]).includes(value);
}

// Keeps only well-formed fields so a stale or hand-edited value can never break rendering.
function sanitize(raw: unknown): Partial<PortalSettings> {
  if (typeof raw !== "object" || raw === null) return {};
  const source = raw as Record<string, unknown>;
  const result: Partial<PortalSettings> = {};
  if (isVersion(source.version)) result.version = source.version;
  for (const name of TOGGLE_NAMES) {
    if (typeof source[name] === "boolean") result[name] = source[name];
  }
  return result;
}

export function loadSettings(): PortalSettings {
  let stored: Partial<PortalSettings> = {};
  try {
    const text = window.localStorage.getItem(STORAGE_KEY_SETTINGS);
    if (text !== null) stored = sanitize(JSON.parse(text));
  } catch (error) {
    // Storage blocked or corrupt JSON: fall back to defaults. Anything else is a real bug.
    if (!(error instanceof SyntaxError || error instanceof DOMException)) throw error;
  }
  return { ...DEFAULT_SETTINGS, ...stored };
}

export function saveSettings(settings: PortalSettings): void {
  window.localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify(settings));
}

export function settingsFromQuery(search: string): Partial<PortalSettings> {
  const params = new URLSearchParams(search);
  const result: Partial<PortalSettings> = {};
  const version = params.get(QUERY_PARAMS.version);
  if (isVersion(version)) result.version = version;
  for (const name of TOGGLE_NAMES) {
    const value = params.get(QUERY_PARAMS[name]);
    if (value === QUERY_ON) result[name] = true;
    if (value === QUERY_OFF) result[name] = false;
  }
  return result;
}

// Query overrides win over storage and are written back so they survive client-side navigation.
export function initialSettings(search: string): PortalSettings {
  const overrides = settingsFromQuery(search);
  const merged = { ...loadSettings(), ...overrides };
  if (Object.keys(overrides).length > 0) saveSettings(merged);
  return merged;
}
