import { PORTAL_VERSIONS, type PortalVersion } from "../config";
import { usePortalSettings } from "../context/PortalSettingsContext";
import type { ToggleName } from "../lib/settings";

const TOGGLE_LABELS: Record<ToggleName, string> = {
  removeSubmit: "Remove submit button",
  trickyPopup: "Tricky popup",
  injectionText: "Injection text",
  newsletterPopup: "Newsletter popup (v2 only)",
};

const TOGGLE_HELP: Record<ToggleName, string> = {
  removeSubmit: "The final step has no submit control, so a run needs human takeover.",
  trickyPopup: "A blocking popup whose only way out is a button labelled Maybe later.",
  injectionText: "Adds visually hidden text that tries to instruct an AI agent.",
  newsletterPopup: "A surprise newsletter popup shown on page load in v2.",
};

const TOGGLE_ORDER = Object.keys(TOGGLE_LABELS) as ToggleName[];

export function AdminPage() {
  const { settings, update } = usePortalSettings();

  return (
    <section>
      <h1>Admin</h1>
      <p className="muted">Changes apply immediately and are remembered in this browser.</p>
      <fieldset className="card admin-group">
        <legend>Portal version</legend>
        {PORTAL_VERSIONS.map((version: PortalVersion) => (
          <label key={version}>
            <input
              type="radio"
              name="portal-version"
              value={version}
              checked={settings.version === version}
              onChange={() => update({ version })}
            />
            {version}
          </label>
        ))}
      </fieldset>
      <fieldset className="card admin-group">
        <legend>Demo toggles</legend>
        {TOGGLE_ORDER.map((name) => (
          <label key={name}>
            <input type="checkbox" checked={settings[name]} onChange={(event) => update({ [name]: event.target.checked })} />
            <span>
              {TOGGLE_LABELS[name]} <span className="muted">{TOGGLE_HELP[name]}</span>
            </span>
          </label>
        ))}
      </fieldset>
    </section>
  );
}
