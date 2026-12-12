---
trigger: glob
globs: frontend/**
---

# Frontend rules (React, Vite, TypeScript, Tailwind)

## TypeScript
- `strict: true`, plus `noUncheckedIndexedAccess`. No `any`; use `unknown` and narrow. No `@ts-ignore` without a comment explaining why.
- Types for API data live in `src/api/types.ts` and match `docs/API.md` field names (snake_case).
- `type` for unions and data shapes; `interface` only for component props when extending.

## React
- Function components and hooks only. One component per file, named export matching the file name.
- Keep components small: a page composes sections; sections compose UI pieces. Split anything past ~150 lines.
- Props typed explicitly. No prop drilling past 2 levels; lift into a hook or context.
- No logic-heavy code in JSX. Compute values above the `return`.
- Lists need stable `key`s from data IDs, never array indexes.
- No `useEffect` for derived state or data fetching; use TanStack Query for server data and compute derived values directly.

## Data fetching
- TanStack Query for all server state. Query keys from one `queryKeys` helper.
- One typed API client (`src/api/client.ts`) using `fetch`, `credentials: 'include'`, base URL from env. It throws a typed `ApiError` built from the `docs/API.md` error shape.
- One hook per resource (`useWorkflows`, `useRun(id)`, `useCreateToken`). Components never call `fetch` directly.
- Poll running runs with `refetchInterval` (2s) only while status is `queued`, `running` or `paused`.
- Invalidate related queries after mutations; show a toast on success and on error.

## Forms
- `react-hook-form` + `zod` schemas. Validation messages are plain and specific.
- Disable submit while pending. Never clear a form on a failed submit.
- Password fields are write-only: never prefill them from the API.

## Routing and layout
- React Router. Routes defined in one file. Each page in `src/pages/<Page>/`.
- Every page handles four states: loading (skeleton), empty, error (with retry), and data.

## Styling
- Tailwind only. No inline `style` except for computed values. No new CSS files unless needed for a third-party widget.
- Colors and spacing from the design tokens in `tailwind.config`; no random hex values.
- Status colors come from one `statusStyles` map (success, failed, healed, paused, queued, running).
- Support dark mode via the `dark:` variant.

## Accessibility
- Use real elements (`button`, `a`, `label`). Every input has a label. Icon-only buttons have `aria-label`.
- Visible focus styles. Modals trap focus and close on Escape.
- Don't use color alone to show status; pair it with text or an icon.

## Structure
```
src/
  api/          client.ts, types.ts, queryKeys.ts, hooks/
  components/   shared UI (Button, Badge, Table, Drawer, Modal, ...)
  features/     feature folders (runs, workflows, profiles, ...)
  pages/
  lib/          utils, formatters
```
