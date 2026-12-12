# Plan: dashboard-settings-extension

Status: **planned, not started** (written 2026-12-13 on `main` at `c62f458`). This is the last Phase 7 feature in `docs/build-plan.md`. A new session can start from this file alone.

Goal: replace the "coming soon" placeholders for `/extension` and `/settings` with real pages, including editable limits, so the whole demo can be run from the dashboard with no console or `.env` edits.

## Decisions already made (do not re-ask)

1. **Limits are included.** Nothing is skipped: Extension page, Settings page with Account, AI providers and Limits.
2. **Reset to defaults:** `PATCH /settings` accepts `null` for a limit to clear its override and fall back to the environment default. This is an addition to the endpoint 63 contract in `docs/API.md`. The user approved it ("go with your recommendations"), so edit `docs/API.md` in the backend lane: document the `null` rule, and change the `pruned_dom_token_budget` example from 3000 to 2500 to match the code and `.env.example`.
3. **Disconnect button** revokes the most recently used token, after a confirmation. It does not revoke all tokens.
4. **Sidebar status card** ("Extension connected", "AI providers healthy") is wired to `GET /extension/status` and `GET /health`.
5. **Two worktrees in parallel** (they share no files): backend `settings-api` and frontend pages. Merge backend first, then frontend.

## No schema change

The `settings` table already exists (`backend/app/models/platform.py`, `Setting`: `key` unique string, `value` JSONB, empty by default, "code supplies defaults for missing keys"). Do not write a migration. Endpoints 62 and 63 already exist in `docs/API.md`.

## Lane A: backend `settings-api` (worktree `.worktrees/settings-api`, branch `feat/settings-api`)

Own test stack: copy `.env`, add `COMPOSE_PROJECT_NAME=bafs-settings-api`, `FRONTEND_PORT=8084`, `PORTAL_PORT=8094`, `BACKEND_PORT=8003`, `DB_PORT=5435`, and a gitignored `docker-compose.local.yml` that renames the backend and worker image (`autofill-agent-backend:settings-api`). Start mock-portal before the full pytest so portal tests pass. Never run `docker system prune`.

Build:
1. `backend/app/api/settings.py` (router `/settings`, cookie auth), `schemas/settings.py`, `services/settings.py`; register in `main.py`.
2. `GET /settings` returns the 8 limits (saved override, else the environment default from `config.py`): `max_ai_attempts_per_step`, `max_ai_attempts_per_run`, `breaker_failures_in_a_row`, `max_steps_per_run`, `max_run_minutes`, `takeover_timeout_minutes`, `heal_min_confidence`, `pruned_dom_token_budget` (this key maps to `Settings.pruner_token_budget`). Plus `ai_providers` (Groq primary, Gemini fallback): `configured` (a key exists), `model` from the environment, `last_error: null` (nothing records it yet), never a key. Plus `browser: {"driver": "chromium"}`.
3. `PATCH /settings` accepts any subset of `limits`; `null` clears that override. Validate ranges and return 422: `max_ai_attempts_per_step` 0 to 5 (0 turns AI healing off); the others follow the constraints already on the fields in `config.py`. Store in the `settings` table. Log key names and new values at INFO, never anything secret.
4. Apply overrides when a run starts: in `backend/app/engine/runner.py`, where `settings = settings or get_settings()` (around line 644), load the overrides and use a copy of the settings (`model_copy(update=...)`) for that run. Guards, healer, pruner, breaker threshold and takeover timeout already read from that object, so a change takes effect on the next run with no worker restart.
5. Tests: defaults with no overrides; patch persists and a partial patch keeps the others; `null` clears an override; each range gives 422; cookie required (401); a new run uses the override (for example a per-run AI budget of 1 makes a heal pause after one attempt); no API keys in any response or log.
6. Checks inside the backend container: `ruff check .`, `ruff format --check .`, `mypy app`, full `pytest`. Then run the `api-contract-checker` agent for endpoints 62 and 63. After the merge, run `e2e-verifier`.
7. Commit conventionally, tick nothing yet.

## Lane B: frontend pages (worktree `.worktrees/settings-extension-pages`, branch `feat/settings-extension-pages`, `frontend/` only)

No stack needed; test with msw. Follow `docs/design/dashboard/10-extension.png`, `10-extension-token-created.png`, `12-settings.png`, `docs/design/tokens.md` and `.claude/rules/frontend.md` (4 states per page, tokens only, a11y, dark-mode-safe).

**Extension page (`/extension`)**
- Install card: a Download button that fetches `GET /extension/package` as a blob, so a 404 (no build in the image) shows a toast and not raw JSON; the 3 install steps; leave out the version number (the API does not return it).
- Connection card from `GET /extension/status`: connected or not, last seen, **Disconnect** (revoke the most recently used token, with confirmation), and a "Preview connect page" link to `/connect-extension`. Name the browser from the most recently used token in the list.
- API tokens table from `GET /tokens`: name, source (`connect` or `manual`), created, last used, **Revoke** with confirmation. **Create token** opens a name dialog (`POST /tokens`), then a one-time panel shows the plain token with a Copy button and a warning. The token lives only in component state and is cleared on close; it must never enter the query cache, storage or logs.
- Recent mapping logs from `GET /mappings`: page URL, profile or document used, `filled / total`, edited count, date; pagination; search by URL. Clicking a row expands `GET /mappings/{id}`: page field, profile key, value, result chip (Filled, User edited, Left empty, Failed).

**Settings page (`/settings`)**
- Left sub-nav: Account, AI providers, Limits.
- Account: email (read-only) and Change password (current, new, confirm) using the existing hook in `api/hooks/useAuth.ts`. Take the minimum length from what the backend enforces (the design says 12; check `backend/app/api/auth.py` and the service before copying). A 401 on the current password shows a clear message.
- AI providers from `GET /settings` (Connected or Missing key, model name, role). Never show keys.
- Limits: the 4 design fields first (attempts per step, attempts per run, circuit breaker threshold, takeover timeout), then an "Advanced" group for max steps, max run minutes, heal confidence and pruner token budget. **Save limits** sends only the changed fields; disabled until something changes; server 422 messages show under the field. **Reset to defaults** sends `null` for every limit.

**Shared:** `api/types.ts`, `api/queryKeys.ts`, hooks `useTokens.ts`, `useExtensionStatus.ts`, `useMappings.ts`, `useSettings.ts`; replace the placeholders in `router.tsx` (the `/extension` and `/settings` routes); wire the sidebar status card; tick `dashboard-settings-extension` in `docs/build-plan.md` and update the Phase 7 status line. The Cancel button on `/connect-extension` already goes to `/extension`.

Tests (Vitest, msw): the 4 states on each table and form; create token shows the secret once and it is gone from the DOM after closing; revoke asks first and a 404 shows a message; download 404 toast; row expand; password mismatch, short password and 401; provider chips for both states; limits save sends only changed fields; 422 shows under the field; Reset sends nulls.

Checks: `cd frontend && npm run lint && npm run typecheck && npm test && npm run build`. The frontend tests can be flaky under load (timeouts); rerun a failing file in isolation before treating it as a real failure.

## After both lanes merge

1. Rebuild the stack: `docker compose up -d --build backend frontend`, then `docker compose up -d worker`.
2. Walk the real pages: create a token and copy it once; revoke it; look at mapping logs after an extension fill; change a limit and watch a new run use it (for example set attempts per run to 15 and run the v2 heal demo).
3. Render the pages and compare them with the design PNGs, as was done for the extension options page.
4. Remove the two worktrees, branches, the `bafs-settings-api` containers, volumes (`bafs-settings-api_pgdata`, `bafs-settings-api_artifacts`) and image.

## Project conventions for the new session

- One feature per worktree: `git worktree add .worktrees/<name> -b feat/<name> main`, copy `.env`, add a unique `COMPOSE_PROJECT_NAME`.
- Subagents build and report; verify their checks yourself, review security-sensitive code yourself, and ask the user before any squash-merge.
- Commit messages are conventional commits with **no** `Co-Authored-By` and **no** "Generated with Claude Code" lines (the user's standing preference).
- Ask the user before changing `docs/API.md` (except the approved edit above), the database schema, `docker-compose*.yml` or Dockerfiles, dependencies, or the extension's `manifest.json` permissions. The approved extension permissions are `activeTab`, `scripting`, `storage`, `sidePanel`, `tabs`.
- Only one pytest process per database at a time; the main stack's backend container mounts the main checkout, so run main-branch backend tests there.

## Open items carried from earlier work (not part of this feature)

For `security-pass` (Phase 10), unless the user says otherwise:
- Connect flow: add a PKCE check (extension sends a challenge, approve stores it, exchange requires the verifier). This changes the bodies of endpoints 53 and 54 in `docs/API.md`.
- Rate limits for login and the connect exchange are keyed on nginx's address (`request.client.host`), so one client's failures can block everyone briefly. Fix by trusting the forwarded client address from nginx (uvicorn `--forwarded-allow-ips` in `docker-compose.yml`).
- The connect backend's three new env vars (`DASHBOARD_ORIGIN`, `CONNECT_EXCHANGE_ATTEMPT_LIMIT`, `CONNECT_EXCHANGE_WINDOW_SECONDS`) are not forwarded by `docker-compose.yml` (`x-backend-env`), so they stay at their code defaults in Docker.
- `POST /extension/map` does not require `mappings:write` (it only checks the read scope for its source). Existing tests rely on a `documents:read`-only token mapping documents; decide whether to change that.
- Extension document download is authorized by any profile link or earlier mapping, not by document status; profiles and documents are not scoped per user (single-tenant).
- No total body-size limit on `POST /extension/map`.
- The live-takeover follow-ups listed under Phase 6 in `docs/build-plan.md`.
- Some frontend tests time out when the machine is busy; harden their waits.
- Phase 9 (sandbox workflows) and Phase 10 (ARCHITECTURE.md, security pass, demo video, `v1.0.0`) are still to do.
