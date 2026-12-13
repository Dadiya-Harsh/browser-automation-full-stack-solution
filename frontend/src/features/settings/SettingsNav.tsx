export const SETTINGS_SECTIONS = [
  { id: "settings-account", label: "Account" },
  { id: "settings-ai-providers", label: "AI providers" },
  { id: "settings-limits", label: "Limits" },
];

export function SettingsNav() {
  return (
    <nav aria-label="Settings sections" className="flex gap-1 lg:flex-col">
      {SETTINGS_SECTIONS.map((section) => (
        <a
          key={section.id}
          href={`#${section.id}`}
          className="rounded px-3 py-2 text-sm text-fg-muted hover:bg-subtle hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          {section.label}
        </a>
      ))}
    </nav>
  );
}
