# Browser Automation Full-Stack Solution

AI-assisted browser automation with self-healing selectors, plus a Chrome extension that fills web forms from your saved profiles.

Built for the MokshTech Full Stack AI Developer assessment (Assignment 04).

## What it does

- **Runs browser workflows on its own.** Log in, click through pages, fill multi-step forms, upload and download files, extract paginated tables. Each workflow runs in its own isolated Chromium inside Docker.
- **Fixes itself when a site changes.** Steps run with saved selectors and no AI. When a selector breaks, the worker sends a trimmed-down view of the page to an LLM, gets the right element back, checks it, retries, and saves the fix. The next run uses the fixed selector with no AI call.
- **Hands over to a human when stuck.** If healing fails, the run pauses and you can watch and control the browser live from the dashboard, then resume.
- **Fills forms in your own Chrome.** The extension reads the form, maps each field to a saved profile, lets you review and edit every value, then fills it. It works with React, Angular and Vue inputs, dropdowns, date pickers and file uploads. It never clicks Submit for you.
- **Keeps a full trail.** Every failed or healed step stores a screenshot, DOM snapshot, error, and the AI's before/after selector.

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

Details: [`ARCHITECTURE.md`](./ARCHITECTURE.md) · API contract: [`API.md`](./API.md)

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

On first start the backend runs migrations and creates a demo account, demo profile, demo credential and sample workflows.

**Demo login:** `demo@autofill.local` / `demo1234`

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
| `GROQ_API_KEY` | yes | `gsk_...` | Primary LLM |
| `GROQ_MODEL` | yes | set from Groq's model list | Kept in env so it can change without code changes |
| `GEMINI_API_KEY` | yes | `AIza...` | Fallback LLM |
| `GEMINI_MODEL` | yes | set from Gemini's model list | |
| `FERNET_KEY` | yes | see above | Never commit this |
| `JWT_SECRET` | yes | see above | Dashboard sessions |
| `POSTGRES_USER` | yes | `autofill` | |
| `POSTGRES_PASSWORD` | yes | `change-me` | |
| `POSTGRES_DB` | yes | `autofill` | |
| `BROWSER_DRIVER` | no | `chromium` | `chromium` (default) or `obscura` |
| `WORKER_CONCURRENCY` | no | `2` | Parallel runs per worker |
| `PUBLIC_URL` | no | `http://localhost:8080` | Used in extension connect links |

## Install the Chrome extension

Chrome doesn't let websites install extensions, so it's loaded manually:

1. In the dashboard, go to **Extension** → **Download extension** and unzip it.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and pick the unzipped folder.
4. Click the extension icon → **Settings** → enter your backend URL (`http://localhost:8080`) → **Connect**.
5. Approve the connection in the dashboard tab that opens. The extension shows "Connected as …".

Prefer copy-paste? Create a token under **Extension → API tokens** and paste it into the extension settings instead.

### Using it

1. Open any web form (try `http://localhost:8090`).
2. Click the extension icon to open the side panel and pick a profile.
3. Click **Scan this page**, review and edit the values, then click **Fill**.
4. Check the form and click the page's own Submit button.

## Run the self-healing demo

1. Dashboard → **Workflows** → **Add candidate - mock portal** → **Run now**. All steps pass with no AI calls.
2. Switch the mock portal to its new layout: open `http://localhost:8090/admin` and select **v2** (renamed ids, new button text, a surprise modal).
3. Run the workflow again. Broken steps show as **healed** in the run timeline, with old vs new selector, the AI's reason and screenshots.
4. Run it a third time. It passes with **no AI calls**, because the fixed selectors were saved.
5. In the admin panel, enable **remove submit button**. Run again. The run pauses, open the live view, click **Take over**, finish the step by hand, then **Resume**.

## Project structure

```
.
├── docker-compose.yml
├── docker-compose.prod.yml   # production overrides (Traefik, no dev ports)
├── .env.example
├── API.md                    # endpoint contracts
├── ARCHITECTURE.md           # design and trade-offs
├── backend/                  # FastAPI app + worker (same image)
│   ├── alembic/
│   └── app/
│       ├── api/              # routers
│       ├── models/           # SQLAlchemy
│       ├── schemas/          # Pydantic
│       ├── services/         # llm, crypto, extraction, field mapping
│       └── engine/           # worker, runner, actions, healer, pruner, guards
├── frontend/                 # React dashboard
├── extension/                # Chrome MV3 extension
├── mock-portal/              # test SPA for the demo
└── tests/
```

## Common commands

```bash
docker compose up --build          # start everything
docker compose logs -f worker      # watch runs
docker compose down                # stop
docker compose down -v             # stop and wipe the database

# migrations
docker compose exec backend alembic upgrade head
docker compose exec backend alembic revision --autogenerate -m "message"

# tests
docker compose exec backend pytest
cd extension && npm test

# rebuild the extension
cd extension && npm install && npm run build
```

## Deployment

Playwright needs a real container with a browser, so serverless platforms can't run the worker. Deploy the same Compose stack to any Linux server or VM:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d
```

- Put it behind a reverse proxy with HTTPS (Traefik labels are in `docker-compose.prod.yml`).
- Only `frontend` (and `mock-portal`, if you want it public) should be reachable. Postgres, the worker and noVNC stay on the internal network.
- Give the worker at least 2 GB RAM and `shm_size: 1gb` for Chromium.
- Back up the `postgres_data` and `artifacts` volumes.
- Point the extension's Backend URL at your domain.

## Security notes

- Portal passwords are encrypted with Fernet, decrypted only inside the worker right before use, never returned by the API and never logged.
- AI keys live only in the backend `.env`. The extension never holds them.
- Extension tokens are stored hashed, limited to profile reading and form mapping, and revocable from the dashboard.
- Page text sent to the AI is treated as untrusted data. The AI can only pick an element from a numbered list, and every answer is checked before use.
- The extension only runs on the tab you click it on and never sends full page HTML.

More in [`ARCHITECTURE.md`](./ARCHITECTURE.md#security).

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

Only public automation sandboxes and the local mock portal are used:

- [The Internet](https://the-internet.herokuapp.com/): dynamic loading, frames, alerts, upload/download
- [SauceDemo](https://www.saucedemo.com/): login and checkout, including edge-case users
- [OWASP Juice Shop](https://demo.owasp-juice.shop/): SPA with auth and forms (or run it locally with Docker)

## License

MIT