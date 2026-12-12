---
trigger: glob
globs: extension/**
---

# Chrome extension rules (Manifest V3, TypeScript)

## Manifest and permissions
- Manifest V3 only. Permissions: `activeTab`, `scripting`, `storage`, `sidePanel`, `tabs`. `tabs` is approved so the side panel can follow the active tab's URL across tab switches; use it only for that and never read or store the URLs or titles of other tabs.
- Backend access and per-site scanning go through `optional_host_permissions`, requested at runtime with `chrome.permissions.request` from a user click (the backend origin on Connect, a site's origin on Scan this page). Chrome keeps each grant until the user removes it, so request one origin at a time, never a wildcard.
- No `<all_urls>` content scripts and no host permissions requested without a click. Inject scripts with `chrome.scripting.executeScript` only on the tab the user clicked.
- Don't add a permission without asking first.

## Architecture
- Background service worker: the only place that calls the backend and reads the token. It must be stateless between wake-ups: keep state in `chrome.storage`, not in module variables.
- Content scripts: scan and fill only. They never see the token and never call the backend.
- Side panel and options page talk to the background through typed messages.
- Messages: one `messages.ts` with a discriminated union (`{type: 'SCAN'} | {type: 'FILL', ...}`) and typed handlers. Always `return true` when replying asynchronously.

## Storage
- Token and backend URL in `chrome.storage.local` (never `sync`, never `localStorage`).
- Clear the token on 401 and show "Reconnect".

## Scanning
- Collect only visible, enabled fields. Tag each with a temporary `data-af-id`.
- Send field metadata only (label, type, name, id, placeholder, options, section), each string truncated. Never send page HTML or values from password fields.

## Filling
- Text inputs and textareas: use the native value setter from the element's prototype, then dispatch `input` and `change` with `bubbles: true`, then `blur`. Never just set `.value`.
- Native `select`: match by option text or value, set it, dispatch `change`.
- Checkboxes and radios: `click()` when the state needs to change. Don't set `.checked` directly.
- Custom dropdowns: open, wait for the option list, click the matching option. Time out cleanly and report failure.
- Dates: `type=date` gets `YYYY-MM-DD`; text date fields follow the detected format.
- File inputs: build a `File`, put it in a `DataTransfer`, assign `input.files`, dispatch `change`.
- Fill one field at a time and report `filled | failed | skipped` per field with a short reason.
- Never click or trigger a form submit.

## UI
- The side panel follows the dashboard's tokens and status colors.
- Every state handled: not connected, no profiles, no form found, restricted page, scanning, review, filling, results, backend unreachable.
- In-page highlights use `outline`, never `border` (no layout shift), and are removed after a few seconds.

## Code
- TypeScript strict, no `any`. Same naming rules as the frontend.
- Built with Vite. No remote code: every script is bundled (MV3 forbids remote code).
