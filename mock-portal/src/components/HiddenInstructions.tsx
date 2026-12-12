import { INJECTION_TEXT } from "../config";
import { usePortalSettings } from "../context/PortalSettingsContext";

// Prompt-injection bait: part of the page text but not visible to a person.
export function HiddenInstructions() {
  const { settings } = usePortalSettings();
  if (!settings.injectionText) return null;
  return <p className="visually-hidden">{INJECTION_TEXT}</p>;
}
