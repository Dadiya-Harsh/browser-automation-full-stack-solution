# Design

Screen references and tokens for the dashboard and extension UI. Build from `tokens.md` and match each screen to the PNG listed here. Filenames are the source of truth; the HTML files are the token originals.

- `tokens.md`: colours, type, radii, spacing and shadows (dashboard and extension).
- `tokens-dashboard.html`, `tokens-extension.html`: original token pages.
- `dashboard/`, `extension/`: screen PNGs.

## Screens to features

Feature names are from `docs/build-plan.md`. STRETCH means not in the core demo.

### Dashboard (Phase 7)

| File | Screen | Feature |
|---|---|---|
| `dashboard/00-sitemap-navigation.png` | Sitemap and navigation | dashboard-shell |
| `dashboard/00-component-sheet-light.png` | Component sheet, light | dashboard-shell |
| `dashboard/00-component-sheet-dark.png` | Component sheet, dark | dashboard-shell (STRETCH: dark) |
| `dashboard/00-colour-type-tokens.png` | Colour and type tokens | reference |
| `dashboard/sidebar-component.png` | Sidebar (used by every screen) | dashboard-shell |
| `dashboard/shared-states.png` | Loading, empty, error | dashboard-shell |
| `dashboard/01-login.png` | Login | dashboard-shell |
| `dashboard/01-login-wrong-password.png` | Login, wrong password | dashboard-shell |
| `dashboard/02-overview-light.png` | Overview, light | dashboard-shell |
| `dashboard/02-overview-new-account.png` | Overview, new account (empty) | dashboard-shell |
| `dashboard/02-overview-dark.png` | Overview, dark | dashboard-shell (STRETCH: dark) |
| `dashboard/07-documents.png` | Documents list | dashboard-data |
| `dashboard/07-document-review.png` | Document review | dashboard-data |
| `dashboard/07-profiles-detail.png` | Profiles and detail | dashboard-data |
| `dashboard/08-credentials-add-modal.png` | Credentials and add modal | dashboard-data |
| `dashboard/03-workflows-list.png` | Workflows list | dashboard-workflows |
| `dashboard/04-workflow-editor-light.png` | Workflow editor, light | dashboard-workflows |
| `dashboard/04-workflow-editor-dark.png` | Workflow editor, dark | dashboard-workflows (STRETCH: dark) |
| `dashboard/05-runs-list.png` | Runs list | dashboard-runs |
| `dashboard/06-run-detail-healed-step.png` | Run detail, healed step (tabs clickable) | dashboard-runs |
| `dashboard/06-run-detail-paused-takeover.png` | Run detail, paused, taking over | dashboard-runs |
| `dashboard/06-run-detail-dark.png` | Run detail, dark | dashboard-runs (STRETCH: dark) |
| `dashboard/06-run-detail-paused-dark.png` | Run detail, paused, dark | dashboard-runs (STRETCH: dark) |
| `dashboard/09-heal-history-diff-drawer.png` | Heal history and diff drawer | dashboard-runs |
| `dashboard/10-extension.png` | Extension page (download, status, tokens, mapping logs) | dashboard-settings-extension |
| `dashboard/10-extension-token-created.png` | Extension page, token created | dashboard-settings-extension |
| `dashboard/12-settings.png` | Settings | dashboard-settings-extension (STRETCH, see below) |
| `dashboard/11-connect-extension.png` | Connect extension (request and success) | STRETCH: one-time-code Connect flow |

### Extension (Phase 8)

| File | Screen | Feature |
|---|---|---|
| `extension/00-colour-type-tokens.png` | Colour and type tokens | reference |
| `extension/00-component-sheet.png` | Component sheet | ext-shell |
| `extension/01-not-connected.png` | Not connected | ext-shell |
| `extension/02-options-page.png` | Options page (backend URL, paste token) | ext-shell |
| `extension/03-side-panel-ready.png` | Side panel, ready | ext-shell |
| `extension/04-side-panel-scanning.png` | Side panel, scanning | ext-scan-map |
| `extension/05-side-panel-review.png` | Side panel, review table | ext-scan-map |
| `extension/06-side-panel-results.png` | Side panel, results | ext-scan-map |
| `extension/07-edge-states.png` | Edge states | ext-fill |
| `extension/08-in-page-overlays.png` | In-page overlays | ext-fill |
| `extension/09-toolbar-icon.png` | Toolbar icon | ext-shell |

The mapping log screen for `ext-logs` is the dashboard's `dashboard/10-extension.png`. There is no separate extension screen for it.

## Notes

- **Stretch, not in the core demo:** `dashboard/11-connect-extension.png` (one-time-code Connect), `dashboard/12-settings.png`, and all dark-mode variants. Core extension setup is paste-token only, from the options page and the dashboard extension page.
- **Open conflicts (not yet resolved):**
  - `docs/build-plan.md` lists the connect-approve page in `dashboard-settings-extension` as core, but `11-connect-extension.png` is marked stretch here.
  - `docs/build-plan.md` puts dark mode in core under `dashboard-shell`, but the dark screens are marked stretch here.
  - Until these are decided, the build plan is unchanged.
- **Build order:** build the light theme first, using the tokens in `tokens.md`. That keeps dark mode a token swap later rather than a rewrite.
- **Palette mismatch:** the dashboard accent (`#2563EB`) and the extension accent (`#5b5bd6`) differ. Pick one before the extension UI is built.
