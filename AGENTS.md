# AGENTS.md

Guidance for AI Agents when working in this repository.

## Project

AI-assisted browser automation with self-healing selectors, a React dashboard, and a Chrome MV3 extension that fills web forms from saved profiles. Everything except the extension runs in Docker Compose.

## Source of truth
- `docs/requirements.md`: what the assignment asks for. Check new work against it.
- `docs/API.md`: every endpoint must match it. Ask before changing it.
- `docs/build-plan.md`: phases and features. Tick features off when merged.
- `docs/architecture-plan.md`: design decisions (`docs/API.md` and `build-plan.md` win if they disagree).
- `docs/design/tokens.md` and `docs/design/README.md`: UI tokens and the screen PNGs each feature builds against. UI work must follow them.
Read these only when the task needs them.
## Services

| Service | Stack | Role |
|---|---|---|
| `frontend` | React, Vite, TypeScript, Tailwind, served by nginx | Dashboard. nginx proxies `/api` to backend and `/vnc` to the worker's noVNC |
| `backend` | FastAPI, SQLAlchemy 2.0, Alembic, Pydantic v2 | API for the dashboard and extension |
| `worker` | Playwright (async Python), Chromium, Xvfb, noVNC | Runs workflows; same image as backend, different command |
| `postgres` | PostgreSQL 16 | Main store and job queue (`SKIP LOCKED`, no broker) |
| `mock-portal` | Vite SPA | Test site with v1 and v2 layouts for the healing demo |
| `extension` | Chrome MV3, TypeScript, Vite | Maps form fields to profiles via the backend, fills after user review |

Backend layout: `app/api` routers · `app/schemas` Pydantic · `app/models` SQLAlchemy · `app/services` llm, crypto, credentials, profiles, documents, extraction, workflows, runs, heals, storage, seed_demo · `app/engine` worker, queue, scheduler, browser, runner, steps, step_types, actions, modals, templates, artifacts, pruner, guards, healer, heal_prompt, heal_verify (Phase 6 adds live takeover).

## Commands

```bash
# Run
docker compose up --build
docker compose logs -f worker
docker compose down            # add -v to wipe the database

# Migrations (backend runs upgrade head on start; use these for new revisions)
docker compose exec backend alembic upgrade head
docker compose exec backend alembic revision --autogenerate -m "<message>"

# Backend checks
docker compose exec backend ruff check . && docker compose exec backend ruff format --check .
docker compose exec backend mypy app
docker compose exec backend pytest -x
docker compose exec backend pytest tests/path/test_file.py::test_name   # single test

# Frontend checks
cd frontend && npm run lint && npm run typecheck && npm test

# Extension
cd extension && npm run lint && npm run typecheck && npm test && npm run build
```

Local setup needs a gitignored `.env` with `GROQ_API_KEY`, `GROQ_MODEL`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `FERNET_KEY`, `JWT_SECRET` and `DB_*`. The README has the commands to generate the secrets.

## Self-healing flow

The core behavior, spread across `runner.py`, `healer.py`, `pruner.py` and `guards.py`:

1. Run the step with its saved selector. No AI call.
2. On failure: try fallback selectors, then dismiss any unexpected modal and retry once.
3. Still failing: prune the page to a numbered list of elements and send it to the LLM (Groq first through the OpenAI SDK, Gemini as fallback).
4. The LLM picks an element number. Code builds the selector and verifies it before use.
5. On success, save the new selector so later runs make no AI call.
6. When the heal budget runs out, pause the run for human takeover in the live view, then resume.

Every failed or healed step stores a screenshot, raw DOM, pruned DOM, error and old/new selector.

## How to work

- Make the smallest change that does the job. Edit existing files; don't regenerate whole files.
- Before saying a task is done, run the checks for the part you changed and report the result. If you couldn't run them, say so.
- Never invent results, metrics or test output.
- Ask before changing `docs/API.md`, the database schema, `docker-compose*.yml`, or the extension's `manifest.json` permissions.
- Don't add a dependency without saying why. Pin versions.

## Coding rules

Conventions live in `.agents/rules/` and load automatically:

- `general.md`, `security.md`: always on
- `python-backend.md`, `automation-engine.md`: backend files
- `frontend.md`: dashboard
- `extension.md`: Chrome extension
- `testing.md`: test files

Follow them. If a rule conflicts with a task, ask before breaking it.
## Workflow and git

- Skills live in `.agents/skills/` (`phase`, `feature`, `check`, `commit`, `docs-sync`, `finish`) and review agents in `.agents/agents/` (`code-reviewer`, `test-runner`). Use them.
- One feature per git worktree under `.worktrees/<name>` on branch `feat/<name>`, with its own gitignored `.env` (own `COMPOSE_PROJECT_NAME` and ports). Never edit the main checkout or another worktree.
- Only one test process per database: wait for any running pytest before starting another. Run ruff, mypy and the full pytest to completion before reporting a backend change.
- Conventional commits. Do NOT add `Co-Authored-By` or "Generated with ..." lines to commits or PRs. Do not push. Stop for approval before merging to `main`.
