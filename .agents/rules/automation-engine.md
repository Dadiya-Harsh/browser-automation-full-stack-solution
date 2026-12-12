---
trigger: glob
globs: backend/app/engine/**
---

# Automation engine rules (worker, Playwright, healing)

## Playwright
- Async API only (`playwright.async_api`).
- One browser per worker process, one new `BrowserContext` per run, always closed in `finally`. Never share a context between runs.
- Load and save `storage_state` per credential, never per worker.
- Use locators (`page.locator(...)`, `get_by_role`, `get_by_label`) and rely on auto-waiting. No `time.sleep` / `wait_for_timeout` for syncing; wait for a state (`visible`, `attached`) or a URL / response instead.
- Every action has an explicit timeout from the step (`timeout_ms`) with a default from settings.
- Frames: resolve through `frame_locator` from the step's `frame_selector`; never guess frame indexes.
- Downloads via `page.expect_download()`, saved under the run's artifact folder.
- Tracing on for every run (`context.tracing.start(screenshots=True, snapshots=True)`), saved at the end.

## Step execution order (don't change without updating ARCHITECTURE.md)
1. Main selector → 2. fallback selectors → 3. dismiss unexpected modal and retry once → 4. AI heal → 5. pause for human.
- Each attempt is recorded in `run_steps.attempts`.
- Write the `run_steps` row as soon as a step finishes, not at the end of the run.

## Actions
- Each action is one function in `actions.py` with the same signature: `async def run_<action>(ctx: StepContext) -> StepResult`.
- Register actions in one dict. Adding an action = function + options schema + test against the mock portal.
- Templates (`{{profile.x}}`, `{{credential.x}}`) are resolved in one place before the action runs. Credential values are masked in every log and result.

## Pruner
- Pure function: page snapshot in, numbered element lines out. No AI calls, no side effects. Must be unit-testable without a browser (feed it saved JSON).
- Hard token budget from settings. Trim lowest-ranked lines first; never cut mid-line.
- Each element line capped in length; visible text truncated.

## Healer
- AI returns `{element, confidence, reason}`; code builds the selector (priority: `data-testid` → `id` → `name` → role + accessible name → short CSS path).
- Verify before saving: exactly one match, visible, right type for the action, confidence ≥ setting. Log rejected answers with a reason.
- On success: new selector becomes main, old one moves to the front of `fallback_selectors`, write `heal_events`.
- Respect budgets in `guards.py` (per step, per run). Never loop on healing.

## Guards
- All limits (heal budget, breaker threshold, max steps, max run time, takeover timeout) live in settings and are checked in `guards.py`, not scattered.
- Circuit breaker trips after N consecutive failed runs on the same step: disable workflow, flag it, stop.

## Artifacts
- On every failed or healed step: full-page screenshot, raw DOM, pruned DOM, error. Paths stored in DB; files under `/data/artifacts/<run_id>/`.
- Blur or skip screenshots of steps that fill credentials.

## Worker loop
- Heartbeat row updated every few seconds.
- Graceful shutdown on SIGTERM: finish or fail the current step, mark the run `failed` with reason `worker_stopped`, close the browser.
