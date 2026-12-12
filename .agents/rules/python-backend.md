---
trigger: glob
globs: backend/**/*.py
---

# Python backend rules (FastAPI, SQLAlchemy 2.0, Pydantic v2)

## Language and tooling
- Python 3.12. Type hints on every function signature and return. `mypy` must pass (strict on `app/`).
- Format and lint with `ruff` (line length 100). Imports sorted by ruff. No unused imports.
- Use `pathlib.Path`, f-strings, `datetime` with `timezone.utc` (never naive datetimes).
- Prefer `async` for anything doing I/O. Never call blocking I/O (requests, time.sleep, sync DB) inside async code; use `httpx.AsyncClient`, `asyncio.sleep`, async SQLAlchemy.

## Structure
- Layers: `api` (routers) → `services` (business logic) → `models` (DB). Routers stay thin: parse input, call a service, return a schema.
- No DB queries or AI calls inside routers.
- One router per resource in `app/api/`, mounted under `/api`. Paths, methods and fields must match `docs/API.md`.
- Shared dependencies (`get_db`, `get_current_user`, `get_extension_token`) live in `app/api/deps.py`.

## FastAPI
- Every endpoint declares `response_model` and an explicit `status_code`.
- Request and response bodies are Pydantic models in `app/schemas/`. Never return ORM objects or raw dicts.
- Separate schemas for create / update / read (`WorkflowCreate`, `WorkflowUpdate`, `WorkflowRead`). Update schemas have all fields optional.
- Errors: raise `AppError(code, message, status, details)` from `app/core/errors.py`. One exception handler turns it into the `docs/API.md` error shape. Don't raise bare `HTTPException` with ad-hoc bodies.
- Pagination through one shared helper returning `{items, page, page_size, total}`.
- Long work (extraction, runs) is queued and returns `202`; never block a request on Playwright or a slow AI call.

## Pydantic v2
- `model_config = ConfigDict(from_attributes=True)` on read schemas.
- Use `Field(..., min_length=, max_length=, ge=, le=)` for limits instead of manual checks.
- Use `Literal` or `StrEnum` for status/action fields, shared with the models.
- Settings via `pydantic-settings` in `app/config.py`, read once.

## SQLAlchemy 2.0
- Typed declarative models: `Mapped[...]` and `mapped_column(...)`. No legacy `Column` style or `Query` API.
- Queries with `select()`, `session.scalars()`, `session.execute()`. Async session (`AsyncSession`).
- Every table: UUID primary key `id`, `created_at`, and `updated_at` where rows change. Timestamps timezone-aware.
- JSONB for flexible fields (`data`, `options`, `fallback_selectors`). Validate their shape with Pydantic before writing.
- Add indexes for columns used in filters (`runs.status`, `runs.workflow_id`, `heal_events.step_id`).
- Every schema change goes through an Alembic migration with a clear message. Review autogenerate output; never edit an applied migration.
- Use `select ... with_for_update(skip_locked=True)` for claiming queued runs.

## AI calls
- All LLM calls go through `app/services/llm.py`. Nothing else imports the OpenAI SDK.
- `temperature=0`, JSON output, validated with a Pydantic model. Invalid output counts as a failed attempt.
- Groq first; on timeout, 429, 5xx or invalid JSON, retry once then fall back to Gemini.
- Model names and base URLs come from settings, never hard-coded.
- Log provider, model, token counts and latency for each call (never the prompt's secret values).

## Logging
- `structlog` (or stdlib logging with a JSON formatter). Bind `run_id`, `step_id`, `user_id` where known.
- Levels: `debug` for detail, `info` for state changes, `warning` for retries and heals, `error` for failures with `exc_info`.
