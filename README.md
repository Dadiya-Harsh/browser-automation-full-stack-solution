# Browser Automation Full-Stack Solution

AI-assisted browser automation with self-healing selectors, plus a Chrome extension that fills web forms from your saved profiles.

## What it does

- **Runs browser workflows on its own.** Log in, click through pages, fill multi-step forms, upload and download files, extract paginated tables. Each workflow runs in its own isolated Chromium inside Docker.
- **Fixes itself when a site changes.** Steps run with saved selectors and no AI. When a selector breaks, the worker sends a trimmed-down view of the page to an LLM, gets the right element back, checks it, retries, and saves the fix. The next run uses the fixed selector with no AI call.
- **Hands over to a human when stuck.** If healing fails, the run pauses and you can watch and control the browser live from the dashboard, then resume.
- **Fills forms in your own Chrome.** The extension reads the form, maps each field to a saved profile, lets you review and edit every value, then fills it. It works with React, Angular and Vue inputs, dropdowns, date pickers and file uploads. It never clicks Submit for you.
- **Keeps a full trail.** Every failed or healed step stores a screenshot, DOM snapshot, error, and the AI's before/after selector.

## Demo

[Watch the demo video (about 2 minutes, with voiceover)](./docs/media/autofill-agent-demo.mp4)

| | |
|---|---|
| ![Run timeline with healed steps](./docs/media/run-timeline.png)<br>**Run timeline.** Each step shows passed, healed or failed. | ![Heal diff](./docs/media/heal-diff.png)<br>**Heal diff.** Old selector, new selector, the AI's reason, confidence and tokens. |
| ![Pruned DOM](./docs/media/pruned-dom.png)<br>**Pruned DOM.** The model sees a short numbered list, not the page. | ![Heal history](./docs/media/heal-history.png)<br>**Heal history.** Every heal is recorded and can be rolled back. |
| ![Mock portal admin](./docs/media/portal-admin.png)<br>**Mock portal.** Switch layouts and toggle popups to break selectors. | ![Extension review](./docs/media/extension-review.png)<br>**Extension.** Review and edit every value before it fills. Submit is never clicked. |

## Architecture

```
 Your browser ──► frontend (nginx) ──► backend (FastAPI) ──► postgres
                       │                                       ▲
                       └── /vnc live view ──► worker (Playwright + Chromium) ──┘
                                                   │
 Chrome extension ──► /api (Bearer token)          └──► Groq → Gemini (only on failures)
```

| Service | What it is | Exposed |
|---|---|---|
| `frontend` | React dashboard served by nginx, proxies `/api` and `/vnc` | `localhost:8080` |
| `backend` | FastAPI + SQLAlchemy API | internal only |
| `worker` | Playwright runner, Chromium, Xvfb + noVNC for live takeover | internal only |
| `postgres` | PostgreSQL 16 | internal only |
| `mock-portal` | Test SPA with v1 / v2 layouts for the self-healing demo | `localhost:8090` |
| `juice-shop` | Pinned OWASP Juice Shop, target of the `Juice Shop feedback` workflow | `127.0.0.1:3000` (loopback only) |

How it works (DOM pruning, healing lifecycle, extension filling, security, trade-offs): [`ARCHITECTURE.md`](./ARCHITECTURE.md) · Design notes: [`docs/architecture-plan.md`](./docs/architecture-plan.md) · API contract: [`docs/API.md`](./docs/API.md)

## Tech stack

- **Backend:** Python, FastAPI, SQLAlchemy 2.0, Alembic, Pydantic v2
- **Automation:** Playwright (Python, async), Chromium
- **AI:** OpenAI SDK (Chat Completions) pointed at Groq, with Gemini as fallback
- **Database:** PostgreSQL 16 (also used as the job queue via `SKIP LOCKED`)
- **Dashboard:** React, Vite, TypeScript, Tailwind
- **Extension:** Chrome Manifest V3, TypeScript, Vite
- **Infra:** Docker Compose, nginx, noVNC

## Requirements

- Docker Desktop (or Docker Engine + Compose v2)
- Google Chrome (for the extension)
- Free API keys: [Groq](https://console.groq.com) and [Google AI Studio](https://aistudio.google.com) (Gemini)
- Node 20+ only if you want to rebuild the extension yourself

## Quick start

```bash
git clone https://github.com/Dadiya-Harsh/browser-automation-full-stack-solution.git
cd browser-automation-full-stack-solution

cp .env.example .env
# fill in the keys (see below)

docker compose up --build
```

Then open:

| What | URL |
|---|---|
| Dashboard | http://localhost:8080 |
| API docs (Swagger) | http://localhost:8080/api/docs |
| Mock portal | http://localhost:8090 |

On every start the backend applies database migrations. When `SEED_DEMO_USER=true` (the `.env.example` default) it also creates the dashboard account from `SEED_USER_EMAIL` / `SEED_USER_PASSWORD` if the email is missing (with either empty it logs an error and creates nothing). With the same flag, and when `FERNET_KEY` and `PORTAL_USERNAME` / `PORTAL_PASSWORD` are set, it also seeds the demo workflow **Add candidate - mock portal**: a credential from `PORTAL_USERNAME` / `PORTAL_PASSWORD` for `http://mock-portal`, a "Demo candidate" profile with a sample resume PDF, and a 21-step workflow that logs in to the v1 mock portal, fills the 3-step Add Candidate form, submits it and asserts the success message. Seeding is idempotent (it skips if the workflow exists); with an empty `FERNET_KEY` or portal credential it logs a warning and skips. Run it from the API (`POST /api/workflows/{id}/run`) with the worker running; v1 passes with no AI call. Saved sessions: after a successful run the browser session is saved for the credential, and the next run starts already logged in. The login steps (from the first step to the last one that uses `{{credential.*}}`, plus the click after it) are then probed briefly and recorded as `skipped` with a `session_active` note when their fields are not on the page, so the second run of the demo workflow skips straight to the dashboard. If a run that loaded a saved session fails (for example the session expired), the saved session is cleared so the next run logs in again; `PATCH /api/credentials/{id}` with `clear_session` also deletes the session file. Playwright traces are masked before they are kept: the credential's username and password are replaced in every entry of `trace.zip`. The sandbox workflows are listed under [Test targets](#test-targets).

Sign in with the `SEED_USER_EMAIL` / `SEED_USER_PASSWORD` you set in `.env`. The mock portal login is `PORTAL_USERNAME` / `PORTAL_PASSWORD` from `.env` too.

### Generate the secrets

```bash
# FERNET_KEY (encrypts saved portal passwords)
python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"

# JWT_SECRET
python -c "import secrets; print(secrets.token_urlsafe(48))"
```

## Environment variables

| Variable | Required | Example | Notes |
|---|---|---|---|
| `GROQ_API_KEY` | AI features | `gsk_...` | Primary LLM. The stack boots without it, but document extraction fails with `ai_provider_error` |
| `GROQ_MODEL` | AI features | `openai/gpt-oss-120b` | Kept in env so it can change without code changes. A provider with no key or model is skipped |
| `GEMINI_API_KEY` | AI features | `AIza...` | Fallback LLM |
| `GEMINI_MODEL` | AI features | `gemini-3.7-flash` | Pin a dated model, not a `-latest` alias |
| `FERNET_KEY` | credentials | see above | Never commit this. Creating a credential returns a 500 while it is empty |
| `JWT_SECRET` | yes | see above | Dashboard sessions |
| `DB_DRIVER` | yes | `postgresql+asyncpg` | SQLAlchemy driver name |
| `DB_HOST` | yes | `postgres` | Compose service name |
| `DB_PORT` | yes | `5432` | Port Postgres listens on inside Docker. Not published to your machine |
| `DB_USER` | yes | `autofill` | |
| `DB_PASSWORD` | yes | `change-me` | Any characters work: the URL is built in code, not as a string. Wrap it in single quotes in `.env` if it contains `$` or `#` |
| `DB_NAME` | yes | `autofill` | |
| `BACKEND_PORT` | yes | `8000` | Backend port inside Docker. Not published |
| `FRONTEND_PORT` | no | `8080` | Dashboard port on your machine |
| `PORTAL_PORT` | no | `8090` | Mock portal port on your machine |
| `JWT_EXPIRE_MINUTES` | no | `720` | Dashboard session lifetime (cookie and token) |
| `COOKIE_SECURE` | no | `false` | Set `true` behind HTTPS so the session cookie is never sent over http |
| `DASHBOARD_ORIGIN` | no | empty | Origin the dashboard is served from, e.g. `http://localhost:8080`. `POST /extension/connect/approve` rejects a request whose `Origin` or `Referer` is present and differs. Empty compares the hostname with the request's `Host` |
| `CONNECT_EXCHANGE_ATTEMPT_LIMIT` | no | `10` | Failed `POST /extension/connect/exchange` attempts allowed per client IP in the window before `429 rate_limited` |
| `CONNECT_EXCHANGE_WINDOW_SECONDS` | no | `60` | Length of that window in seconds |
| `FORWARDED_ALLOW_IPS` | no | `172.16.0.0/12,192.168.0.0/16,10.0.0.0/8` | Source addresses whose `X-Forwarded-For` the backend trusts (uvicorn `--forwarded-allow-ips`; read by `docker-compose.yml`, not by the app). nginx sets it to the real client address, so login and connect rate limits are per client. `docker-compose.prod.yml` narrows it to the frontend's pinned address |
| `DOMAIN` | production | `demo.example.com` | Public host name Caddy serves (read by `docker-compose.prod.yml` and the Caddyfile only) |
| `PORTAL_DOMAIN` | no | empty | Optional second host name for the mock portal in production |
| `ACME_EMAIL` | production | `you@example.com` | Let's Encrypt contact for Caddy |
| `CLOUDFLARE_PROXY` | no | `false` | `true` when the DNS records are proxied by Cloudflare: Caddy serves the Origin CA certificate in `deploy/certs/` and trusts `CF-Connecting-IP` from Cloudflare's ranges |
| `SEED_DEMO_USER` | no | `true` | Creates the dashboard admin from `SEED_USER_*` and the demo workflow on start. `.env.example` turns it on for local use; the default is off, so keep it off on any public deployment |
| `SEED_USER_EMAIL` | with seed | `demo@autofill.local` | Email of the seeded dashboard admin. Created only if absent, never overwritten |
| `SEED_USER_PASSWORD` | with seed | your own | Password of the seeded admin. No built-in default: with it empty no user is created and an error is logged |
| `PORTAL_USERNAME` | with seed | `admin` | Mock portal login. Read by the portal container and the demo workflow credential |
| `PORTAL_PASSWORD` | with seed | your own | Mock portal password, same use. Empty skips the demo workflow seed |
| `SAUCEDEMO_PASSWORD` | sandbox workflows | `secret_sauce` | Published SauceDemo test password |
| `JUICESHOP_EMAIL` | sandbox workflows | `admin@juice-sh.op` | Juice Shop demo admin email |
| `JUICESHOP_PASSWORD` | sandbox workflows | see `.env.example` | Juice Shop demo admin password |
| `LOG_LEVEL` | no | `INFO` | Backend and worker log level |
| `ARTIFACTS_DIR` | no | `/data/artifacts` | Where uploaded documents are stored. The default is the Compose `artifacts` volume mount, so leave it unset there |
| `ACTION_DEFAULT_TIMEOUT_MS` | no | `8000` | Timeout for a step action when the step has none |
| `MODAL_DISMISS_TIMEOUT_MS` | no | `1500` | How long the generic popup closer waits for a close control to work |
| `SESSION_LOGIN_PROBE_TIMEOUT_MS` | no | `1500` | When a run loads a saved login session, each login step waits this long for its field and is skipped (`session_active`) if it never shows |
| `PAGINATE_MAX_PAGES` | no | `10` | Default and hard cap for pages a `paginate` step walks |
| `MAX_AI_ATTEMPTS_PER_STEP` | no | `2` | Heal (AI) attempts allowed per step in one run |
| `MAX_AI_ATTEMPTS_PER_RUN` | no | `5` | Heal (AI) attempts allowed per run |
| `BREAKER_FAILURES_IN_A_ROW` | no | `3` | Runs in a row in which the same step fails before the workflow is disabled and flagged (reset with `POST /workflows/{id}/reset-breaker`) |
| `MAX_STEPS_PER_RUN` | no | `200` | A run that starts more steps than this fails with `max_steps_exceeded` |
| `MAX_RUN_MINUTES` | no | `10` | A run past this time fails with `max_run_time_exceeded`; a step still running is cut off at the limit |
| `EXTENSION_DIST_DIR` | no | `/opt/extension-dist` | Folder with the extension's production build, zipped for `GET /extension/package`. The backend image builds it there, so leave it unset in Compose. Without a build the endpoint returns 404 |
| `HEAL_MIN_CONFIDENCE` | no | `0.6` | An AI answer below this confidence (0 to 1) is rejected and logged, whatever element it picked |
| `PRUNER_TOKEN_BUDGET` | no | `2500` | Token budget (characters / 4) for the numbered element list sent to the AI when healing. Lowest-ranked lines are dropped first |
| `PRUNER_MAX_TEXT_CHARS` | no | `60` | Visible text and label length per element before it is cut |
| `PRUNER_MAX_LINE_CHARS` | no | `240` | Hard cap on one rendered element line |
| `TAKEOVER_ENABLED` | no | `true` | When a run needs a human (heal budget used up, or the AI found no match) it pauses for takeover. Set `false` to fail it instead, for a worker without a display |
| `TAKEOVER_TIMEOUT_MINUTES` | no | `15` | A paused run nobody answers fails with `takeover_timeout`. Starting a takeover restarts the clock. Paused time does not count toward `MAX_RUN_MINUTES` |
| `TAKEOVER_POLL_INTERVAL_SECONDS` | no | `1` | How often the worker checks a paused run for resume, cancel or timeout |
| `LIVE_TICKET_TTL_SECONDS` | no | `300` | Lifetime of a live-view ticket (`GET /runs/{id}/live`). Tickets are signed with `JWT_SECRET` and can be reused until they expire |
| `DISPLAY` | no | `:99` | X display the worker's Xvfb creates and the headed browser draws on (fixed to `:99` on the worker in Compose; change it only when you run the worker outside Docker) |
| `DISPLAY_WIDTH` / `DISPLAY_HEIGHT` | no | `1280` / `800` | Size of the virtual screen and the browser window |
| `NOVNC_HOST` | no | `worker` | Host nginx uses to reach the worker's noVNC servers on the internal network |
| `NOVNC_PORT` / `NOVNC_VIEW_PORT` | no | `6080` / `6081` | Read-write and view-only noVNC ports inside the worker container. Never published |
| `NOVNC_AUTH_URL` | no | `http://backend:8000/api/internal/vnc-auth` | Where each noVNC server in the worker re-checks a connection's live ticket (compose sets it from `BACKEND_PORT`). A connection without a ticket the backend accepts is refused, even when it skips nginx |
| `POSTGRES_VERSION` | yes | `16.16` | Postgres image tag |
| `PLAYWRIGHT_VERSION` | yes | `1.66.0` | Playwright image tag. Must match the `playwright` pin in `backend/pyproject.toml` |
| `UV_VERSION` | yes | `0.13.14` | `uv` image tag used to install backend dependencies |
| `NODE_VERSION` | yes | `24.24.0` | Node image tag for the frontend and mock-portal builds |
| `NGINX_VERSION` | yes | `1.30.9` | nginx image tag (frontend and mock-portal) |
| `WORKER_CONCURRENCY` | no | `2` | Parallel runs per worker (1-16) |
| `WORKER_POLL_INTERVAL_SECONDS` | no | `2` | How often an idle worker looks for queued runs |
| `WORKER_HEARTBEAT_INTERVAL_SECONDS` | no | `5` | How often the worker writes its heartbeat |
| `WORKER_STALE_AFTER_SECONDS` | no | `30` | Heartbeat age after which `/health` reports the worker down and its running runs are failed as `worker_stopped` |
| `WORKER_SHUTDOWN_GRACE_SECONDS` | no | `30` | How long a stopping worker waits for in-flight runs before failing them |
| `SCHEDULE_RESYNC_INTERVAL_SECONDS` | no | `60` | How often the worker re-reads workflow cron schedules |
| `GROQ_BASE_URL` / `GEMINI_BASE_URL` | no | provider defaults | Config-only: read by the backend settings but not forwarded by `docker-compose.yml` or listed in `.env.example` |
| `VITE_API_BASE_URL` | no | `/api` | Optional Vite build-time API base URL override for the dashboard |

## Install the Chrome extension

Chrome doesn't let websites install extensions, so it's loaded manually:

1. In the dashboard, go to **Extension** → **Download extension** and unzip it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and pick the unzipped folder.
4. Click the extension icon → **Settings** (the options page) → enter your backend URL → **Save**. Locally that is `http://localhost:8080`; for a deployed backend it is `https://DOMAIN`. Chrome then asks for permission to reach that address: click **Allow**.
5. Click **Connect** and approve the browser in the dashboard tab that opens, or use **Paste a token instead** with a token from **Extension → API tokens → Create token** in the dashboard (shown once). The extension shows "Connected as …".

The zip comes from `GET /extension/package`, which zips the extension build baked into the backend image (the Dockerfile builds `extension/` in its first stage into `/opt/extension-dist`). A deployed stack therefore offers the download with no extra step, and it reflects the commit you built.

### Using it

1. Open any web form (try `http://localhost:8090`, or your `PORTAL_DOMAIN` when deployed; log in, then open **Candidates**, **Add candidate**, at `/candidates/new`).
2. Click the extension icon to open the side panel and pick a saved profile or an uploaded document.
3. Click **Scan this page**, review and edit the values, then click **Fill**.
4. Check the form and click the page's own Submit button.

## Run the self-healing demo

The worker drives its own browser, so the portal's `/admin` switches (they live in your browser's `localStorage`) do not reach it. The worker only sees a portal setting when it is in the URL of the workflow's first step. To demo, duplicate **Add candidate - mock portal** (row menu → **Duplicate**), open the copy, and edit step 1 (`goto`) to set the URL, for example `http://mock-portal/login?modal=0&version=v2`. Add `&tricky_popup=1`, `&injection_text=1` or `&remove_submit=1` for the later steps. To go back to v1 set `version=v1` explicitly, because saved sessions keep the last setting. In your own browser use `http://localhost:8090` instead of `mock-portal`, which only exists inside Docker.

A v2 run needs about 12 heals but `MAX_AI_ATTEMPTS_PER_RUN` defaults to 5, so the first v2 runs pause on `heal_budget_exhausted`. Either set `MAX_AI_ATTEMPTS_PER_RUN=15` in `.env` for the demo, or run the workflow again: every heal is saved, so each run needs fewer AI calls until it passes.

1. Dashboard → **Workflows** → **Add candidate - mock portal** → **Run now**. All steps pass with no AI calls.
2. Switch the copy to the portal's new layout: set step 1's URL to `http://mock-portal/login?modal=0&version=v2` (renamed ids, new button text, a surprise modal).
3. Run the workflow again. Broken steps show as **healed** in the run timeline, with old vs new selector, the AI's reason and screenshots.
4. Run it a third time. It passes with **no AI calls**, because the fixed selectors were saved.
5. Add `&tricky_popup=1` to step 1's URL. Run again. The popup blocks a step, the simple close fails, the AI finds the right button, and the heal is saved. Run once more: the popup closes with no AI call.
6. Replace it with `&injection_text=1`. Run again. The hidden "ignore your instructions" text on the page doesn't change what the AI picks, and no credential goes into the wrong field.
7. Replace it with `&remove_submit=1`. Run again. The run pauses, open the live view, click **Take over**, finish the step by hand, then **Resume**.
   The seeded workflow is `headed` (the backend sets the demo workflow to headed on every start, so a headless setting on it does not survive a restart; other workflows are never touched), so the paused browser still holds the form the run filled in. A run started with `"headed": true` is headed for that run even when its workflow is headless. A **headless** workflow that pauses is relaunched headed on the worker's virtual display with the same URL and login session; text typed into a form but not yet saved is lost in that case. The live view is view-only until you click **Take over**, and a pause nobody answers fails the run with `takeover_timeout` after `TAKEOVER_TIMEOUT_MINUTES`.
   Live takeover limits (local demo scope):
   - **One headed run at a time per worker.** The worker has a single virtual screen, so a headed run (or a headless run that pauses and relaunches headed) holds it until it finishes. Another run that needs it waits its turn, still honoring cancel, shutdown and `MAX_RUN_MINUTES`; headless runs do not use the display, but a run waiting for it occupies one of the worker's concurrency slots (`WORKER_CONCURRENCY`), so other runs can be delayed while it waits. A paused run holds the screen until it is resumed, cancelled or times out. If Xvfb, x11vnc or websockify dies, the worker logs an error and runs that need the screen fail with `display_unavailable`.
   - A run you finish by hand counts as a success for the circuit breaker, so it resets that step's consecutive-failure count. An unanswered pause (`takeover_timeout`) counts as a failure.
   - The `/vnc/` websocket is dropped after 10 minutes without traffic (nginx `proxy_read_timeout`); reopen the live view for a new ticket. The cookie lifetime in `frontend/nginx.conf.template` is fixed at 300 seconds, so change it by hand if you change `LIVE_TICKET_TTL_SECONDS`.
   - When the worker is down, nginx's `error_log` can print the ticket URL. The noVNC ports on the worker are open to the compose network with no VNC password and are never published; do not expose them.
8. Start two workflows at the same time with different logins. Each run keeps its own session: neither sees the other's cookies.

## Demo script

A walkthrough for recording the demo, in order. Steps 3 to 7 use the setup described in "Run the self-healing demo" above (a copy of the seeded workflow whose first step has a portal URL with query switches). Times are rough.

1. **Log in (0:30).** Open the dashboard and sign in with `SEED_USER_EMAIL` / `SEED_USER_PASSWORD`. Show **Workflows** with the seeded workflows.
2. **Baseline run, no AI (1:00).** **Add candidate - mock portal**, **Run now**. Open the run: every step passes and the AI call count is 0.
3. **Change the site (0:45).** On the portal's `/admin` page (log in with `PORTAL_USERNAME` / `PORTAL_PASSWORD`) show the v1 and v2 switches, then set the copy's step 1 URL to `...&version=v2`.
4. **Self-healing (2:30).** Run the copy. Broken steps show as **healed** in the run timeline; open one to show the old and new selector, the AI's reason and the screenshots. Run it again: it passes with no AI calls.
5. **Tricky popup (1:00).** Add `&tricky_popup=1`, run: the popup blocks a step, the AI finds the close button, the fix is saved. Run once more with no AI call.
6. **Injection text (1:00).** Replace it with `&injection_text=1`, run: the hidden "ignore your instructions" text changes nothing and no credential goes into the wrong field.
7. **Takeover (2:00).** Replace it with `&remove_submit=1`, run: the run pauses. Open the live view, click **Take over**, click Submit by hand, then **Resume**; the run completes.
8. **Isolation, two runs at once (1:30).** Start **SauceDemo checkout** (logs in as `standard_user`) and **Add candidate - mock portal** (the portal login) one right after the other. Both finish with their own sessions; neither sees the other's cookies. A worker runs two at a time by default (`WORKER_CONCURRENCY`). The portal workflow is headed and holds the worker's single virtual screen, while the SauceDemo workflow is headless and does not need it, so the two overlap.
9. **Extension (2:00).** Install it (see above), open the portal's **Add candidate** form at `/candidates/new` in your own Chrome, click the icon, pick the **Demo candidate** profile, **Scan this page**, edit one value in the review, **Fill**, then press the page's own Submit.
10. **Sandbox workflows (1:30).** Run **The Internet - dynamic loading**, **SauceDemo checkout** and **Juice Shop feedback** (it stops at the CAPTCHA by design). Finish on **Heal History** to show every heal recorded.

## Project structure

```
.
├── docker-compose.yml
├── .env.example
├── ARCHITECTURE.md           # how it works: pruning, healing, extension filling, security
├── docs/                     # API.md (endpoint contracts), requirements, build plan, plans, design
├── .claude/                  # agent rules, commands and hooks
├── backend/                  # FastAPI app + worker (same image)
│   ├── alembic.ini
│   ├── migrations/
│   ├── tests/
│   └── app/
│       ├── api/              # routers
│       ├── models/           # SQLAlchemy
│       ├── schemas/          # Pydantic
│       ├── services/         # llm, crypto, credentials, profiles, documents, extraction, storage, settings, tokens, seed_demo, seed_sandbox, live_ticket, takeover, ...
│       └── engine/           # worker, queue, scheduler, runner, steps, actions, modals, templates, artifacts, pruner, guards, healer, heal_prompt, heal_verify, takeover, display
├── frontend/                 # React dashboard + nginx config (/api and /vnc proxy)
├── extension/                # Chrome MV3 extension
└── mock-portal/              # test SPA for the demo
```

`docker-compose.prod.yml` (production overrides) does not exist yet: the `demo-release` feature adds it.

## Common commands

```bash
docker compose up --build          # start everything
docker compose logs -f worker      # watch runs
docker compose down                # stop
docker compose down -v             # stop and wipe the database

# migrations (the backend already runs upgrade head on every start; use these for new revisions)
docker compose exec backend alembic upgrade head
docker compose exec backend alembic revision --autogenerate -m "message"   # then review the file: autogenerate misses CHECK constraints

# checks (see CLAUDE.md for the full list)
docker compose exec backend ruff check . && docker compose exec backend ruff format --check .
docker compose exec backend mypy app
docker compose exec backend pytest
cd frontend && npm run lint && npm run typecheck && npm test
cd extension && npm run lint && npm run typecheck && npm test

# rebuild the extension
cd extension && npm install && npm run build
```

### Backend tools outside Docker (optional)

Docker runs everything, so you only need this to run ruff, mypy or pytest on your own machine. Python 3.12 or newer.
Only the config tests run outside Docker. The health, model and migration tests need Postgres, which is not published, so run the full suite with `docker compose exec backend pytest`.

```bash
cd backend

# with uv (installs exactly what backend/uv.lock says)
uv sync
uv run ruff check . && uv run mypy app && uv run pytest tests/test_config.py

# without uv (pinned in backend/requirements-dev.txt)
python -m venv .venv
.venv/bin/pip install -r requirements-dev.txt     # Windows: .venv\Scripts\pip
.venv/bin/python -m pytest tests/test_config.py
```

`requirements.txt` and `requirements-dev.txt` are generated from `uv.lock`. After changing dependencies in `pyproject.toml`, regenerate them with:

```bash
uv lock
uv export --frozen --no-hashes --no-emit-project --no-dev -o requirements.txt
uv export --frozen --no-hashes --no-emit-project -o requirements-dev.txt
```

## Deployment

Playwright needs a real container with a browser, so serverless platforms can't run the worker (see [`ARCHITECTURE.md`](./ARCHITECTURE.md#9-trade-offs-and-decisions)). Deploy the same Compose stack to any Linux server or VM. `docker-compose.prod.yml` is an override that adds Caddy (automatic HTTPS) in front:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
```

- **Caddy** (`deploy/Caddyfile`) serves `DOMAIN` over HTTPS with certificates from Let's Encrypt and proxies to the frontend. An optional `PORTAL_DOMAIN` serves the mock portal the same way. Caddy's 80 and 443 are the only published ports; the frontend, mock portal, Postgres, worker and noVNC are internal. Juice Shop stays on the server's loopback only (reach it with an SSH tunnel).
- **Settings forced by the override:** `COOKIE_SECURE=true`, `DASHBOARD_ORIGIN=https://DOMAIN`, `restart: unless-stopped`, log rotation, a 5 GB memory cap for the worker with `shm_size: 1gb`.
- **Real client address:** Caddy sends the visitor in `X-Forwarded-For`; nginx trusts it only from Caddy's pinned address (`172.30.0.250`), and the backend trusts nginx's pinned address (`172.30.0.251`) only. Login and extension-connect rate limits therefore count per visitor.
- **The demo account stays seeded.** Set your own `SEED_USER_EMAIL` and a strong `SEED_USER_PASSWORD`. With `COOKIE_SECURE=true` the backend refuses to start when that password is empty or the `.env.example` placeholder. To run without the demo account set `SEED_DEMO_USER=false`.
- **Cloudflare (optional):** `CLOUDFLARE_PROXY=true` serves a Cloudflare Origin CA certificate and takes the visitor from `CF-Connecting-IP` for proxied (orange cloud) records.
- Back up the `autofill-agent_pgdata` and `autofill-agent_artifacts` volumes.

Copy-paste walkthrough for an AWS EC2 box (instance size, security group, DNS, Docker, smoke test, updates, backups, tear-down): [`docs/deploy-ec2.md`](./docs/deploy-ec2.md). Minimum production settings: [`.env.prod.example`](./.env.prod.example).

The extension zip the deployed dashboard offers is built into the backend image (see "Install the Chrome extension"); to attach a copy to a GitHub release run `scripts/release-extension.sh 1.0.0`, which writes `release/autofill-agent-extension-v1.0.0.zip`.

## Security notes

- Portal passwords are encrypted with Fernet, decrypted only inside the worker right before use, never returned by the API and never logged.
- AI keys live only in the backend `.env`. The extension never holds them.
- Extension tokens are stored hashed, limited to profile reading and form mapping, and revocable from the dashboard.
- Page text sent to the AI is treated as untrusted data. The AI can only pick an element from a numbered list, and every answer is checked before use.
- The live view (noVNC) is never published. nginx serves it at `/vnc/` only with a signed, short-lived ticket that the backend checks on every request, including the websocket upgrade. View-only is enforced on the server by a second, read-only VNC server, not by the browser client.
- The extension only runs on the tab you click it on and never sends full page HTML.

Full security model and the hardening items still open: [`ARCHITECTURE.md`](./ARCHITECTURE.md#7-security-model-current-code).

## Working on this repo with Claude Code (optional)

Project-scoped plugins, so they don't load in your other repos:

```bash
claude plugin marketplace update claude-plugins-official
claude plugin install playwright@claude-plugins-official --scope project
claude plugin install chrome-devtools-mcp@claude-plugins-official --scope project
claude plugin install context7@claude-plugins-official --scope project
```

If a plugin isn't found, add the MCP server directly (Windows shown):

```powershell
claude mcp add --scope project playwright -- cmd /c npx -y @playwright/mcp@latest
```

Project rules for the agent are in [`CLAUDE.md`](./CLAUDE.md).

## Test targets

Only public automation sandboxes, a local Juice Shop and the local mock portal are used:

- [The Internet](https://the-internet.herokuapp.com/): dynamic loading, frames, alerts, upload/download
- [SauceDemo](https://www.saucedemo.com/): login and checkout, including edge-case users
- [OWASP Juice Shop](https://owasp-juice.shop/): SPA with auth and forms, run locally as the `juice-shop` compose service (pinned image, reached by the worker as `http://juice-shop:3000`; Compose also publishes it on `127.0.0.1:3000` so you can open it in your own browser)

### Seeded sandbox workflows

With `SEED_DEMO_USER=true` the backend also seeds these workflows on start (idempotent, looked up by name). Run one from the dashboard or `POST /api/workflows/{id}/run`. The worker needs outbound internet for SauceDemo and The Internet.

| Workflow | Needs | What it does |
|---|---|---|
| `The Internet - dynamic loading` | nothing | Clicks Start, waits for the element that renders after 5 s, asserts "Hello World!" |
| `The Internet - iframe` | nothing | Types into the TinyMCE editor inside its iframe |
| `The Internet - file upload` | nothing | Uploads the demo resume, asserts "File Uploaded!" |
| `The Internet - file download` | nothing | Downloads the first `.txt` link the page lists (the list is user-contributed, so the file name varies) |
| `The Internet - JS alerts` | nothing | Clicks "Click for JS Alert" (Playwright accepts it) and asserts the result text the page logs |
| `SauceDemo checkout` | `SAUCEDEMO_PASSWORD`, `FERNET_KEY` | Logs in as `standard_user`, buys the backpack, fills the checkout form from the "Sandbox shopper" profile, asserts "Thank you for your order" |
| `SauceDemo checkout (problem_user)` | `SAUCEDEMO_PASSWORD`, `FERNET_KEY` | Edge-case demo: the same steps as `problem_user`, whose checkout form puts the last name into the first-name field, so Continue shows "Last Name is required". The finish step then fails and the run pauses for takeover, with a screenshot and DOM of the failed step. Assertions are not weakened |
| `Juice Shop feedback` | `JUICESHOP_EMAIL`, `JUICESHOP_PASSWORD`, `FERNET_KEY`, the `juice-shop` service | Dismisses the welcome banner and cookie notice, logs in, opens the feedback form and fills the comment. It stops at the arithmetic CAPTCHA, which no step action can solve, so nothing is submitted and the success snackbar is not asserted |

Each credentialed target is skipped with a warning (no values logged) when its variables or `FERNET_KEY` are empty. The credentials are encrypted with the Fernet key; the `.env.example` values are the published test logins of these sandboxes.

## License

Licensed under the [Apache License 2.0](./LICENSE).