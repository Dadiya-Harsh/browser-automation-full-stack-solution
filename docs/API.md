# AutoFill Agent — Backend API Contract

Version: v1 (draft)
Base URL: `/api` (served through the frontend nginx, e.g. `http://localhost:8080/api`)

The worker does **not** use this API. It reads and writes Postgres directly. This API is for the dashboard and the Chrome extension.

---

## 1. Conventions

### Auth

| Caller | How | Where it's used |
|---|---|---|
| Dashboard | JWT in an httpOnly cookie `af_session`, set by `POST /auth/login` | Every endpoint except `/extension/*` Bearer routes and `/health` |
| Extension | `Authorization: Bearer <api_token>` | Only `/extension/*` routes marked **Bearer** |

Extension tokens are scoped. They can read profiles, map fields, save mapping logs and fetch document files for upload fields. They **cannot** read credentials, start runs or change workflows.

### Formats
- JSON everywhere except file uploads (`multipart/form-data`) and file downloads.
- IDs are UUID strings.
- Timestamps are ISO 8601 in UTC: `"2026-12-10T17:30:00Z"`.
- Field names are `snake_case`.

### Pagination (list endpoints)
Query: `?page=1&page_size=20` (max 100)

```json
{
  "items": [],
  "page": 1,
  "page_size": 20,
  "total": 134
}
```

### Errors
Every error has the same shape:

```json
{
  "error": {
    "code": "validation_error",
    "message": "start_url must be a valid URL",
    "details": { "field": "start_url" }
  }
}
```

| HTTP | `code` | When |
|---|---|---|
| 400 | `bad_request` | Malformed body |
| 401 | `unauthorized` | Missing or invalid session / token |
| 403 | `forbidden` | Token scope doesn't allow this |
| 404 | `not_found` | Resource doesn't exist |
| 409 | `conflict` | Wrong state (e.g. resume a run that isn't paused) |
| 413 | `file_too_large` | Upload over limit (default 20 MB) |
| 415 | `unsupported_file_type` | Upload not PDF / XLSX / CSV / DOCX |
| 422 | `validation_error` | Body fails schema validation |
| 429 | `rate_limited` | Too many requests |
| 502 | `ai_provider_error` | Groq and Gemini both failed |
| 500 | `internal_error` | Anything else |

### Shared enums

```text
RunStatus      = queued | running | paused | success | failed | cancelled
StepStatus     = pending | running | passed | failed | healed | skipped
StepAction     = goto | click | fill | select | check | upload | download | wait_for
                 | switch_frame | dismiss_modal | extract_table | paginate | assert_text
ProfileType    = candidate | vendor | invoice | custom
DocStatus      = uploaded | processing | done | failed
RunTrigger     = manual | scheduled
Confidence     = high | medium | low | none
FillResult     = filled | failed | skipped
```

---

## 2. Endpoint index

| # | Method | Path | Auth | Purpose |
|---|---|---|---|---|
| 1 | GET | `/health` | none | Liveness + dependencies |
| 2 | POST | `/auth/login` | none | Dashboard login |
| 3 | POST | `/auth/logout` | cookie | Logout |
| 4 | GET | `/auth/me` | cookie | Current user |
| 5 | POST | `/auth/change-password` | cookie | Change password |
| 6 | GET | `/stats/overview` | cookie | Overview cards + attention list |
| 7 | POST | `/documents` | cookie | Upload a document |
| 8 | GET | `/documents` | cookie | List documents |
| 9 | GET | `/documents/{id}` | cookie | Document + extracted data |
| 10 | GET | `/documents/{id}/file` | cookie | Download original file |
| 11 | POST | `/documents/{id}/extract` | cookie | Re-run extraction |
| 12 | DELETE | `/documents/{id}` | cookie | Delete document |
| 13 | GET | `/profiles` | cookie | List profiles |
| 14 | POST | `/profiles` | cookie | Create profile |
| 15 | GET | `/profiles/{id}` | cookie | Get profile |
| 16 | PATCH | `/profiles/{id}` | cookie | Update profile |
| 17 | DELETE | `/profiles/{id}` | cookie | Delete profile |
| 18 | GET | `/credentials` | cookie | List credentials (no passwords) |
| 19 | POST | `/credentials` | cookie | Create credential |
| 20 | PATCH | `/credentials/{id}` | cookie | Update credential |
| 21 | DELETE | `/credentials/{id}` | cookie | Delete credential |
| 22 | GET | `/workflows` | cookie | List workflows |
| 23 | POST | `/workflows` | cookie | Create workflow |
| 24 | GET | `/workflows/{id}` | cookie | Workflow + steps |
| 25 | PATCH | `/workflows/{id}` | cookie | Update workflow settings |
| 26 | DELETE | `/workflows/{id}` | cookie | Delete workflow |
| 27 | PUT | `/workflows/{id}/steps` | cookie | Replace all steps (save editor) |
| 28 | POST | `/workflows/{id}/duplicate` | cookie | Copy workflow |
| 29 | POST | `/workflows/{id}/run` | cookie | Queue a run |
| 30 | POST | `/workflows/{id}/reset-breaker` | cookie | Re-enable after circuit breaker |
| 31 | GET | `/runs` | cookie | List runs |
| 32 | GET | `/runs/{id}` | cookie | Run detail + step timeline |
| 33 | GET | `/runs/{id}/events` | cookie | Live updates (SSE, optional) |
| 34 | POST | `/runs/{id}/cancel` | cookie | Cancel run |
| 35 | POST | `/runs/{id}/takeover` | cookie | Start human control |
| 36 | POST | `/runs/{id}/resume` | cookie | Resume paused run |
| 37 | GET | `/runs/{id}/live` | cookie | Get live view (noVNC) ticket |
| 38 | GET | `/runs/{id}/trace` | cookie | Download Playwright trace |
| 39 | GET | `/runs/{id}/downloads` | cookie | Files the run downloaded |
| 40 | GET | `/runs/{id}/downloads/{file_id}` | cookie | Download one of those files |
| 41 | GET | `/run-steps/{id}` | cookie | One step's full diagnostics |
| 42 | GET | `/run-steps/{id}/screenshot` | cookie | Step screenshot (PNG) |
| 43 | GET | `/run-steps/{id}/dom` | cookie | Raw DOM snapshot (HTML) |
| 44 | GET | `/run-steps/{id}/pruned-dom` | cookie | Pruned snapshot sent to AI |
| 45 | GET | `/heals` | cookie | Heal history |
| 46 | GET | `/heals/{id}` | cookie | One heal with diff |
| 47 | POST | `/heals/{id}/rollback` | cookie | Restore old selector |
| 48 | GET | `/tokens` | cookie | List extension tokens |
| 49 | POST | `/tokens` | cookie | Create token (shown once) |
| 50 | DELETE | `/tokens/{id}` | cookie | Revoke token |
| 51 | GET | `/extension/package` | cookie | Download extension zip |
| 52 | GET | `/extension/status` | cookie | Is an extension connected? |
| 53 | POST | `/extension/connect/approve` | cookie | Approve "Connect extension" |
| 54 | POST | `/extension/connect/exchange` | none (code) | Swap one-time code for token |
| 55 | GET | `/extension/me` | **Bearer** | Who the token belongs to |
| 56 | GET | `/extension/profiles` | **Bearer** | Profiles for the picker |
| 64 | GET | `/extension/documents` | **Bearer** | Documents for the picker |
| 57 | POST | `/extension/map` | **Bearer** | Map form fields to a profile's or document's values |
| 58 | POST | `/extension/mappings` | **Bearer** | Save mapping log after fill |
| 59 | GET | `/extension/documents/{id}/file` | **Bearer** | File for an upload field |
| 60 | GET | `/mappings` | cookie | Mapping logs (dashboard) |
| 61 | GET | `/mappings/{id}` | cookie | One mapping log |
| 62 | GET | `/settings` | cookie | Limits + AI provider status |
| 63 | PATCH | `/settings` | cookie | Update limits |

---

## 3. Health

### 1. `GET /health`
**Response 200**
```json
{
  "status": "ok",
  "version": "0.1.0",
  "db": "ok",
  "worker": { "alive": true, "last_heartbeat_at": "2026-12-10T17:30:00Z" },
  "ai_providers": { "groq": "configured", "gemini": "configured" }
}
```
`status` is `"degraded"` if the worker heartbeat is older than 30 seconds or the DB fails.

---

## 4. Auth (dashboard)

### 2. `POST /auth/login`
**Request**
```json
{ "email": "demo@autofill.local", "password": "demo1234" }
```
**Response 200** — also sets `af_session` cookie (httpOnly, SameSite=Lax, Secure in prod)
```json
{
  "user": { "id": "u-uuid", "email": "demo@autofill.local", "role": "admin", "created_at": "2026-12-01T10:00:00Z" }
}
```
**Errors:** 401 `unauthorized` (wrong email or password, same message for both), 429 `rate_limited`

### 3. `POST /auth/logout`
**Response 204** — clears the cookie.

### 4. `GET /auth/me`
**Response 200**
```json
{ "id": "u-uuid", "email": "demo@autofill.local", "role": "admin", "created_at": "2026-12-01T10:00:00Z" }
```

### 5. `POST /auth/change-password`
**Request**
```json
{ "current_password": "demo1234", "new_password": "a-longer-password" }
```
**Response 204**
**Errors:** 401 wrong current password, 422 new password under 8 characters

---

## 5. Overview

### 6. `GET /stats/overview`
**Response 200**
```json
{
  "runs_today": 14,
  "success_rate_7d": 0.86,
  "heals_7d": 5,
  "needs_attention": [
    {
      "run_id": "r-uuid",
      "workflow_id": "w-uuid",
      "workflow_name": "Add candidate - mock portal",
      "status": "paused",
      "paused_at_step": 6,
      "reason": "Could not find the Submit button after 2 AI attempts",
      "paused_at": "2026-12-10T17:20:00Z"
    }
  ],
  "recent_runs": [
    {
      "id": "r-uuid",
      "workflow_name": "SauceDemo checkout",
      "status": "success",
      "started_at": "2026-12-10T17:00:00Z",
      "duration_ms": 18450,
      "healed_count": 1
    }
  ]
}
```
`recent_runs` returns the last 5. `needs_attention` includes paused runs and workflows disabled by the circuit breaker (`status: "breaker_tripped"`, `run_id: null`).

---

## 6. Documents

### Document object
```json
{
  "id": "d-uuid",
  "filename": "rahul_shah_resume.pdf",
  "mime_type": "application/pdf",
  "size_bytes": 184233,
  "status": "done",
  "profile_type_hint": "candidate",
  "extracted_data": {
    "full_name": { "value": "Rahul Shah", "confidence": "high" },
    "email": { "value": "rahul.shah@example.com", "confidence": "high" },
    "years_of_experience": { "value": "3", "confidence": "medium" }
  },
  "error": null,
  "created_at": "2026-12-10T16:00:00Z"
}
```
`extracted_data` is `null` until `status` is `done`. On `failed`, `error` holds a short reason.

### 7. `POST /documents`
`multipart/form-data`

| Field | Type | Required | Notes |
|---|---|---|---|
| `file` | file | yes | PDF, XLSX, CSV or DOCX, max 20 MB |
| `profile_type_hint` | string | no | `ProfileType`, helps extraction pick a schema |

**Response 202** — extraction runs in the background
```json
{ "id": "d-uuid", "filename": "rahul_shah_resume.pdf", "status": "processing", "created_at": "2026-12-10T16:00:00Z" }
```
**Errors:** 413, 415

### 8. `GET /documents`
Query: `page`, `page_size`, `status`, `q` (filename search)
**Response 200** — paginated list of Document objects without `extracted_data`.

### 9. `GET /documents/{id}`
**Response 200** — full Document object. The dashboard polls this until `status` is `done` or `failed`.

### 10. `GET /documents/{id}/file`
**Response 200** — the original file, with its `Content-Type` and `Content-Disposition: inline`.

### 11. `POST /documents/{id}/extract`
Re-runs extraction (e.g. after it failed or with a new hint).
**Request (optional)**
```json
{ "profile_type_hint": "vendor" }
```
**Response 202**
```json
{ "id": "d-uuid", "status": "processing" }
```

### 12. `DELETE /documents/{id}`
**Response 204**
**Errors:** 409 if a profile still points at it and `?force=true` isn't set.

---

## 7. Profiles

### Profile object
```json
{
  "id": "p-uuid",
  "name": "Rahul Shah - candidate",
  "type": "candidate",
  "data": {
    "full_name": "Rahul Shah",
    "email": "rahul.shah@example.com",
    "phone": "+91 90000 00000",
    "date_of_birth": "1998-04-12",
    "country": "India",
    "years_of_experience": "3",
    "skills": ["Python", "FastAPI", "PostgreSQL"],
    "current_company": "Example Corp",
    "notice_period": "30 days",
    "willing_to_relocate": true
  },
  "files": { "resume": "d-uuid" },
  "source_document_id": "d-uuid",
  "field_count": 10,
  "last_used_at": "2026-12-10T17:00:00Z",
  "created_at": "2026-12-10T16:05:00Z",
  "updated_at": "2026-12-10T16:05:00Z"
}
```
- `data` is a flat or one-level-nested JSON object. Keys are what `{{profile.<key>}}` templates and the extension mapper use.
- `files` maps a key to a document ID, used for file upload fields (`{{profile.files.resume}}`).

### 13. `GET /profiles`
Query: `page`, `page_size`, `type`, `q`
**Response 200** — paginated Profile objects (`data` included).

### 14. `POST /profiles`
**Request**
```json
{
  "name": "Rahul Shah - candidate",
  "type": "candidate",
  "data": { "full_name": "Rahul Shah", "email": "rahul.shah@example.com" },
  "files": { "resume": "d-uuid" },
  "source_document_id": "d-uuid"
}
```
**Response 201** — Profile object.
**Errors:** 422 if `data` isn't an object or a `files` value isn't an existing document.

### 15. `GET /profiles/{id}`
**Response 200** — Profile object.

### 16. `PATCH /profiles/{id}`
Any subset of `name`, `type`, `data`, `files`. `data` is **replaced whole**, not merged.
**Response 200** — Profile object.

### 17. `DELETE /profiles/{id}`
**Response 204**
**Errors:** 409 if a workflow uses it and `?force=true` isn't set.

---

## 8. Credentials

Passwords are write-only. No endpoint ever returns them.

### Credential object
```json
{
  "id": "c-uuid",
  "name": "Mock portal admin",
  "site_url": "http://mock-portal",
  "username": "admin",
  "has_password": true,
  "has_saved_session": true,
  "last_used_at": "2026-12-10T17:00:00Z",
  "created_at": "2026-12-09T10:00:00Z"
}
```

### 18. `GET /credentials`
**Response 200** — paginated Credential objects.

### 19. `POST /credentials`
**Request**
```json
{ "name": "Mock portal admin", "site_url": "http://mock-portal", "username": "admin", "password": "s3cret" }
```
**Response 201** — Credential object.

### 20. `PATCH /credentials/{id}`
Any subset of `name`, `site_url`, `username`, `password`. Changing `password` or `site_url` clears the saved browser session.
Extra field: `"clear_session": true` to force a fresh login next run.
**Response 200** — Credential object.

### 21. `DELETE /credentials/{id}`
**Response 204**
**Errors:** 409 if a workflow uses it and `?force=true` isn't set.

---

## 9. Workflows

### Step object
```json
{
  "id": "s-uuid",
  "order": 3,
  "action": "fill",
  "selector": "#email",
  "fallback_selectors": ["input[name=email]"],
  "value_template": "{{profile.email}}",
  "intent": "Email field on the Add Candidate form",
  "frame_selector": null,
  "timeout_ms": 8000,
  "requires_approval": false,
  "options": {},
  "last_healed_at": "2026-12-08T09:00:00Z",
  "consecutive_failures": 0
}
```
`options` holds action-specific settings:

| Action | `options` example |
|---|---|
| `goto` | `{ "url": "{{workflow.start_url}}/candidates/new" }` |
| `select` | `{ "match": "label" }` (`label` or `value`) |
| `upload` | `{ "file_template": "{{profile.files.resume}}" }` |
| `download` | `{ "save_as": "invoices.csv" }` |
| `wait_for` | `{ "state": "visible" }` |
| `extract_table` | `{ "columns": ["Name", "Amount"], "output_key": "invoices" }` |
| `paginate` | `{ "next_selector": "a.next", "max_pages": 10, "repeat_steps": [5, 6] }` |
| `assert_text` | `{ "expected": "Thank you for your order" }` |

### Workflow object
```json
{
  "id": "w-uuid",
  "name": "Add candidate - mock portal",
  "description": "Logs in and adds one candidate",
  "start_url": "http://mock-portal/login",
  "credential_id": "c-uuid",
  "profile_id": "p-uuid",
  "schedule_cron": null,
  "is_active": true,
  "breaker_tripped": false,
  "headed": false,
  "modal_handlers": [
    {
      "id": "mh-uuid",
      "detect_selector": "div[role=dialog].promo",
      "close_selector": "button[data-action=later]",
      "heal_id": "h-uuid2",
      "created_at": "2026-12-10T17:05:00Z"
    }
  ],
  "last_run": { "id": "r-uuid", "status": "success", "started_at": "2026-12-10T17:00:00Z" },
  "step_count": 9,
  "created_at": "2026-12-09T10:00:00Z",
  "updated_at": "2026-12-10T12:00:00Z"
}
```
`headed: true` runs the browser on the virtual screen so the live view works. Paused runs always switch to headed.

`modal_handlers` are popups this workflow has learned to close. When a popup matching `detect_selector` blocks a step, the worker clicks `close_selector` with no AI call. New handlers are added by AI modal heals (see section 12). They're read-only here; remove one by rolling back its heal.

### 22. `GET /workflows`
Query: `page`, `page_size`, `q`, `is_active`
**Response 200** — paginated Workflow objects (no `steps`).

### 23. `POST /workflows`
**Request**
```json
{
  "name": "Add candidate - mock portal",
  "start_url": "http://mock-portal/login",
  "credential_id": "c-uuid",
  "profile_id": "p-uuid",
  "schedule_cron": "0 2 * * *",
  "headed": false,
  "steps": [
    { "order": 1, "action": "goto", "options": { "url": "{{workflow.start_url}}" }, "intent": "Open login page" },
    { "order": 2, "action": "fill", "selector": "#username", "value_template": "{{credential.username}}", "intent": "Username field" },
    { "order": 3, "action": "fill", "selector": "#password", "value_template": "{{credential.password}}", "intent": "Password field" },
    { "order": 4, "action": "click", "selector": "button[type=submit]", "intent": "Sign in button" }
  ]
}
```
`steps` is optional. Each step must have `action` and `intent`. `selector` is required for every action except `goto`.
**Response 201** — Workflow object with `steps`.
**Errors:** 422 invalid cron, unknown action, missing selector, or a template key that can't resolve (e.g. `{{credential.username}}` with no credential linked).

### 24. `GET /workflows/{id}`
**Response 200** — Workflow object plus `"steps": [Step, ...]` sorted by `order`.

### 25. `PATCH /workflows/{id}`
Any subset of `name`, `description`, `start_url`, `credential_id`, `profile_id`, `schedule_cron`, `is_active`, `headed`.
**Response 200** — Workflow object.

### 26. `DELETE /workflows/{id}`
**Response 204**. Past runs are kept with `workflow_name` copied onto them.
**Errors:** 409 if a run is `running` or `paused`.

### 27. `PUT /workflows/{id}/steps`
Saves the whole step editor at once. Steps with an `id` are updated, steps without one are created, missing ones are deleted.
**Request**
```json
{
  "steps": [
    { "id": "s-uuid-1", "order": 1, "action": "goto", "options": { "url": "{{workflow.start_url}}" }, "intent": "Open login page" },
    { "order": 2, "action": "fill", "selector": "#username", "value_template": "{{credential.username}}", "intent": "Username field" }
  ]
}
```
**Response 200** — `{ "steps": [Step, ...] }`
**Errors:** 409 if a run is `running` or `paused`, 422 same rules as create.

### 28. `POST /workflows/{id}/duplicate`
**Request (optional)** `{ "name": "Add candidate - copy" }`
**Response 201** — new Workflow object with steps. Schedule is cleared.

### 29. `POST /workflows/{id}/run`
**Request (optional)**
```json
{ "profile_id": "p-uuid-override", "headed": true }
```
**Response 202**
```json
{ "run_id": "r-uuid", "status": "queued" }
```
**Errors:** 409 if `is_active` is false or `breaker_tripped` is true.

### 30. `POST /workflows/{id}/reset-breaker`
Clears `breaker_tripped`, resets step failure counters and sets `is_active: true`.
**Response 200** — Workflow object.

---

## 10. Runs

### RunStep object (timeline entry)
```json
{
  "id": "rs-uuid",
  "step_id": "s-uuid",
  "order": 6,
  "action": "click",
  "intent": "Submit button on Add Candidate form",
  "status": "healed",
  "used_selector": "#save-btn",
  "value_preview": null,
  "started_at": "2026-12-10T17:00:12Z",
  "duration_ms": 4210,
  "attempts": [
    { "kind": "selector", "selector": "button#submit", "result": "not_found" },
    { "kind": "fallback", "selector": "button[type=submit]", "result": "not_found" },
    { "kind": "modal_dismiss", "result": "no_modal" },
    { "kind": "ai_heal", "heal_id": "h-uuid", "selector": "#save-btn", "result": "passed" }
  ],
  "error": null,
  "has_screenshot": true,
  "has_dom": true,
  "heal_id": "h-uuid"
}
```
`value_preview` is masked for anything from `{{credential.*}}` (`"••••••"`).

`attempts[].kind`, in the order the worker tries them:

| kind | What happened |
|---|---|
| `selector` | Main selector |
| `fallback` | One of `fallback_selectors` |
| `modal_handler` | A learned `modal_handlers` entry closed a popup, no AI |
| `modal_dismiss` | Simple close (Escape, visible close/X/accept button), no AI |
| `ai_modal` | AI picked the button that closes a blocking popup (`heal_id` set) |
| `ai_heal` | AI picked the step's target element (`heal_id` set) |
| `manual` | Human finished the step during takeover |

Example of a step blocked by a popup the simple close couldn't handle:

```json
"attempts": [
  { "kind": "selector", "selector": "#email", "result": "blocked_by_modal" },
  { "kind": "modal_dismiss", "result": "failed" },
  { "kind": "ai_modal", "heal_id": "h-uuid2", "selector": "button[data-action=later]", "result": "closed" },
  { "kind": "selector", "selector": "#email", "result": "passed" }
]
```

### Run object
```json
{
  "id": "r-uuid",
  "workflow_id": "w-uuid",
  "workflow_name": "Add candidate - mock portal",
  "status": "paused",
  "trigger": "manual",
  "profile_id": "p-uuid",
  "current_step": 6,
  "steps_total": 9,
  "steps_done": 5,
  "healed_count": 1,
  "ai_calls": 2,
  "pause_reason": "Could not find the Submit button after 2 AI attempts",
  "takeover_active": false,
  "error": null,
  "queued_at": "2026-12-10T17:00:00Z",
  "started_at": "2026-12-10T17:00:02Z",
  "finished_at": null,
  "duration_ms": null,
  "has_trace": false,
  "download_count": 0
}
```

### 31. `GET /runs`
Query: `page`, `page_size`, `status` (comma list), `workflow_id`, `trigger`, `from`, `to` (ISO dates), `q` (run ID prefix or workflow name)
**Response 200** — paginated Run objects (no `steps`).

### 32. `GET /runs/{id}`
**Response 200** — Run object plus `"steps": [RunStep, ...]`.
The dashboard polls this every 2 seconds while `status` is `queued`, `running` or `paused`.

### 33. `GET /runs/{id}/events` (optional)
Server-Sent Events. `Content-Type: text/event-stream`.
```text
event: step
data: { ...RunStep }

event: run
data: { ...Run }

event: end
data: { "status": "success" }
```

### 34. `POST /runs/{id}/cancel`
**Response 200** — Run object with `status: "cancelled"`.
**Errors:** 409 if already finished.

### 35. `POST /runs/{id}/takeover`
Marks that a human is controlling the browser. The worker stops sending input until resume.
**Response 200** — Run object with `takeover_active: true`.
**Errors:** 409 if status isn't `paused`.

### 36. `POST /runs/{id}/resume`
**Request**
```json
{ "mark_step_done": true, "new_selector": null }
```
| Field | Meaning |
|---|---|
| `mark_step_done` | `true` = the human finished the stuck step, continue with the next one. `false` = retry the stuck step |
| `new_selector` | Optional. If the human found the right selector, save it on the step (logged as a manual heal) |

**Response 200** — Run object with `status: "running"`.
**Errors:** 409 if status isn't `paused`.

### 37. `GET /runs/{id}/live`
Returns a short-lived ticket for the noVNC websocket. nginx proxies `/vnc/` to the worker and checks the ticket with the backend.
**Response 200**
```json
{
  "ws_url": "/vnc/websockify?ticket=lv_9f2c...",
  "view_only": false,
  "expires_at": "2026-12-10T17:25:00Z"
}
```
`view_only` is `true` unless `takeover_active` is `true`.
**Errors:** 409 if the run isn't `running` or `paused`, or isn't headed.

### 38. `GET /runs/{id}/trace`
**Response 200** — `application/zip` (Playwright trace, open at trace.playwright.dev).
**Errors:** 404 if the run hasn't finished or tracing was off.

### 39. `GET /runs/{id}/downloads`
**Response 200**
```json
{
  "items": [
    { "id": "f-uuid", "filename": "invoices.csv", "size_bytes": 2048, "step_order": 8, "created_at": "2026-12-10T17:01:00Z" }
  ]
}
```

### 40. `GET /runs/{id}/downloads/{file_id}`
**Response 200** — the file, `Content-Disposition: attachment`.

---

## 11. Run step diagnostics

### 41. `GET /run-steps/{id}`
**Response 200** — RunStep object plus:
```json
{
  "error_detail": "TimeoutError: locator('button#submit') not found after 8000ms",
  "page_url": "http://mock-portal/candidates/new?v=2",
  "heal": { "...": "Heal object, see section 12, or null" }
}
```

### 42. `GET /run-steps/{id}/screenshot`
**Response 200** — `image/png`.

### 43. `GET /run-steps/{id}/dom`
**Response 200** — `text/html` with `Content-Disposition: attachment` (never rendered inline, to avoid running page scripts in the dashboard).

### 44. `GET /run-steps/{id}/pruned-dom`
**Response 200**
```json
{
  "token_estimate": 1840,
  "element_count": 52,
  "lines": [
    "[12] button#save-btn \"Save candidate\" (form: Add Candidate)",
    "[13] button.cancel \"Cancel\" (form: Add Candidate)",
    "[14] input[name=email] type=email label=\"Work email\" placeholder=\"you@company.com\""
  ]
}
```

---

## 12. Heals

### Heal object
```json
{
  "id": "h-uuid",
  "workflow_id": "w-uuid",
  "workflow_name": "Add candidate - mock portal",
  "step_id": "s-uuid",
  "step_order": 6,
  "step_intent": "Submit button on Add Candidate form",
  "run_id": "r-uuid",
  "kind": "selector",
  "source": "ai",
  "old_selector": "button#submit",
  "new_selector": "#save-btn",
  "chosen_element": "[12] button#save-btn \"Save candidate\" (form: Add Candidate)",
  "reason": "Button text changed from Submit to Save candidate; it is the only primary button in the form.",
  "confidence": 0.86,
  "provider": "groq",
  "model": "llama-3.3-70b-versatile",
  "prompt_tokens": 1912,
  "completion_tokens": 48,
  "verified": true,
  "rejected_reason": null,
  "rolled_back": false,
  "created_at": "2026-12-10T17:00:14Z"
}
```
- `kind` is `selector` (the step's target was repaired) or `modal` (AI found how to close a blocking popup).
- For `kind: "modal"`: `old_selector` is `null`, `new_selector` is the close button's selector, `step_intent` is the step that was blocked, and the result is saved as a workflow `modal_handlers` entry (`modal_handler_id` set on the heal), not on the step.
- `source` is `ai` or `manual` (from `resume` with `new_selector`).
- `verified: false` with `rejected_reason` (e.g. `"matched 3 elements"`, `"element is not an input"`, `"confidence below 0.6"`) means the AI answer was thrown away.
- `model` comes from `.env`. The value above is only an example.

### 45. `GET /heals`
Query: `page`, `page_size`, `workflow_id`, `kind` (`selector`/`modal`), `verified` (`true`/`false`), `from`, `to`
**Response 200** — paginated Heal objects.

### 46. `GET /heals/{id}`
**Response 200** — Heal object plus `"pruned_dom": { ...same as endpoint 44 }`.

### 47. `POST /heals/{id}/rollback`
For `kind: "selector"`: puts `old_selector` back as the step's main selector and moves `new_selector` to the front of `fallback_selectors`.
For `kind: "modal"`: removes the `modal_handlers` entry it created.
**Response 200** — Heal object with `rolled_back: true`.
**Errors:** 409 if the step changed again since this heal (a newer heal exists).

---

## 13. Extension tokens (dashboard)

### 48. `GET /tokens`
**Response 200**
```json
{
  "items": [
    {
      "id": "t-uuid",
      "name": "Chrome on work laptop",
      "prefix": "af_7Kq2",
      "scopes": ["profiles:read", "mappings:write", "documents:read"],
      "created_via": "connect",
      "last_used_at": "2026-12-10T17:10:00Z",
      "created_at": "2026-12-09T11:00:00Z"
    }
  ]
}
```
`prefix` is the first few characters, so you can tell tokens apart. The full token is never returned again.

### 49. `POST /tokens`
**Request**
```json
{ "name": "Chrome on work laptop" }
```
**Response 201** — the only time `token` is returned
```json
{
  "id": "t-uuid",
  "name": "Chrome on work laptop",
  "token": "af_7Kq2...full-random-string",
  "prefix": "af_7Kq2",
  "scopes": ["profiles:read", "mappings:write", "documents:read"],
  "created_at": "2026-12-10T17:30:00Z"
}
```

### 50. `DELETE /tokens/{id}`
**Response 204**. Any extension using it gets 401 on its next call.

---

## 14. Extension: install and connect

### 51. `GET /extension/package`
**Response 200** — `application/zip`, `Content-Disposition: attachment; filename="autofill-agent-extension.zip"`.

### 52. `GET /extension/status`
**Response 200**
```json
{ "connected": true, "last_seen_at": "2026-12-10T17:10:00Z", "active_tokens": 1 }
```
`connected` is `true` if any token was used in the last 10 minutes.

### 53. `POST /extension/connect/approve`
Called by the "Connect extension" page when the logged-in user clicks **Allow**.
**Request**
```json
{ "device_name": "Chrome on work laptop" }
```
**Response 200**
```json
{
  "code": "cx_4f9a1c...",
  "expires_at": "2026-12-10T17:31:00Z",
  "redirect_url": "/connect-extension/done?code=cx_4f9a1c..."
}
```
The page then navigates to `redirect_url`. The extension watches for that URL, reads `code` and closes the tab. The code is single-use and expires after 60 seconds.

### 54. `POST /extension/connect/exchange`
Called by the extension's background service worker. No cookie, no token: the code is the proof.
**Request**
```json
{ "code": "cx_4f9a1c..." }
```
**Response 200**
```json
{
  "token": "af_7Kq2...full-random-string",
  "token_id": "t-uuid",
  "user": { "id": "u-uuid", "email": "demo@autofill.local" }
}
```
**Errors:** 400 `invalid_code` (unknown, used or expired), 429 `rate_limited`

---

## 15. Extension: working endpoints (Bearer)

### 55. `GET /extension/me`
Used on startup and by the settings page to show "Connected as …".
**Response 200**
```json
{
  "user": { "id": "u-uuid", "email": "demo@autofill.local" },
  "token": { "id": "t-uuid", "name": "Chrome on work laptop", "scopes": ["profiles:read", "mappings:write", "documents:read"] }
}
```
**Errors:** 401 (token revoked or invalid → extension shows Reconnect)

### 56. `GET /extension/profiles`
Query: `q`, `type`
**Response 200** — lightweight list for the picker (no full `data`)
```json
{
  "items": [
    { "id": "p-uuid", "name": "Rahul Shah - candidate", "type": "candidate", "field_count": 10, "last_used_at": "2026-12-10T17:00:00Z" }
  ]
}
```

### 64. `GET /extension/documents`
Lets the user pick an uploaded file (resume PDF, invoice, vendor sheet) as the source instead of a profile. Only documents with `status: "done"` are returned, because mapping uses their extracted data.
Query: `q`, `type` (`ProfileType` hint)
**Response 200**
```json
{
  "items": [
    {
      "id": "d-uuid",
      "filename": "rahul_shah_resume.pdf",
      "mime_type": "application/pdf",
      "profile_type_hint": "candidate",
      "field_count": 12,
      "created_at": "2026-12-10T16:00:00Z"
    }
  ]
}
```

### 57. `POST /extension/map`
The main extension call. The extension sends the **field list only**, never page HTML.

Send **exactly one** of `profile_id` or `document_id`:
- `profile_id`: values come from the profile's `data` and `files`.
- `document_id`: values come from the document's `extracted_data`, and the document itself is offered for file upload fields.

**Request**
```json
{
  "profile_id": "p-uuid",
  "document_id": null,
  "page": {
    "url": "http://mock-portal/candidates/new?step=1",
    "title": "Add Candidate",
    "form_heading": "Personal information"
  },
  "fields": [
    {
      "field_id": "af-1",
      "tag": "input",
      "type": "text",
      "name": "fullName",
      "id": "full-name",
      "label": "Full name",
      "placeholder": "Jane Doe",
      "aria_label": null,
      "required": true,
      "section": "Personal information",
      "options": null,
      "current_value": ""
    },
    {
      "field_id": "af-4",
      "tag": "input",
      "type": "date",
      "name": "dob",
      "id": null,
      "label": "Date of birth",
      "placeholder": null,
      "aria_label": null,
      "required": false,
      "section": "Personal information",
      "options": null,
      "current_value": "",
      "date_format_hint": "YYYY-MM-DD"
    },
    {
      "field_id": "af-5",
      "tag": "select",
      "type": "select-one",
      "name": "country",
      "id": "country",
      "label": "Country",
      "required": true,
      "section": "Personal information",
      "options": [
        { "value": "", "text": "Select…" },
        { "value": "IN", "text": "India" },
        { "value": "US", "text": "United States" }
      ],
      "current_value": ""
    },
    {
      "field_id": "af-10",
      "tag": "input",
      "type": "file",
      "name": "resume",
      "label": "Resume",
      "accept": ".pdf,.docx",
      "required": false,
      "section": "Documents",
      "options": null,
      "current_value": ""
    }
  ]
}
```

| Field | Notes |
|---|---|
| `field_id` | Temporary ID the content script set as `data-af-id` |
| `type` | Input type, or `select-one`, `select-multiple`, `textarea`, `checkbox`, `radio`, `custom-dropdown`, `contenteditable` |
| `options` | For selects, radios and custom dropdowns the script could open. `null` otherwise |
| `date_format_hint` | From input type or placeholder (e.g. `DD/MM/YYYY`) |
| Text limits | Each string is cut to 200 chars; max 150 fields per request |

**Response 200**
```json
{
  "mapping_id": "m-uuid",
  "source": { "type": "profile", "id": "p-uuid", "name": "Rahul Shah - candidate" },
  "summary": { "total": 4, "matched": 3, "low_confidence": 1, "no_match": 0 },
  "fields": [
    {
      "field_id": "af-1",
      "value": "Rahul Shah",
      "display_value": "Rahul Shah",
      "source_key": "full_name",
      "confidence": "high",
      "method": "rule",
      "note": null
    },
    {
      "field_id": "af-4",
      "value": "1998-04-12",
      "display_value": "12 Apr 1998",
      "source_key": "date_of_birth",
      "confidence": "high",
      "method": "rule",
      "note": null
    },
    {
      "field_id": "af-5",
      "value": "IN",
      "display_value": "India",
      "source_key": "country",
      "confidence": "medium",
      "method": "ai",
      "note": "Matched option text 'India'"
    },
    {
      "field_id": "af-10",
      "value": { "document_id": "d-uuid", "filename": "rahul_shah_resume.pdf" },
      "display_value": "rahul_shah_resume.pdf",
      "source_key": "files.resume",
      "confidence": "low",
      "method": "ai",
      "note": "Assumed the resume file"
    }
  ],
  "ai": { "used": true, "provider": "groq", "model": "from-env", "cached": false }
}
```

Rules:
- `value` for a select is always one of the request's `options[].value`, or `null`.
- `value` for a checkbox is `true` / `false`. For a file field it's `{ document_id, filename }`.
- `confidence: "none"` with `value: null` means no match. The extension shows it as "No match".
- `method` is `rule` (matched by name/type/label rules), `ai`, or `cache` (same form seen before).
- Credentials are never used for mapping.

- `source.type` is `profile` or `document`. With a document source, `source_key` points into its `extracted_data`.

**Errors:** 403 (scope), 404 (profile or document not found), 409 (document not `done` yet), 422 (too many fields, or both/neither of `profile_id` and `document_id`), 502 `ai_provider_error` (rule-based matches are still returned with `"partial": true` in this case, status 200 instead of 502)

### 58. `POST /extension/mappings`
Saves what was actually filled, after the user clicked **Fill**.
**Request**
```json
{
  "mapping_id": "m-uuid",
  "results": [
    { "field_id": "af-1", "final_value": "Rahul Shah", "edited": false, "result": "filled", "error": null },
    { "field_id": "af-4", "final_value": "1998-04-12", "edited": false, "result": "filled", "error": null },
    { "field_id": "af-5", "final_value": "IN", "edited": false, "result": "failed", "error": "Option not found after open" },
    { "field_id": "af-10", "final_value": null, "edited": true, "result": "skipped", "error": null }
  ]
}
```
`final_value` for credential-like fields (`type=password`) is never sent; the extension sends `null`.
**Response 201**
```json
{ "mapping_id": "m-uuid", "summary": { "filled": 2, "failed": 1, "skipped": 1, "edited": 1 } }
```

### 59. `GET /extension/documents/{id}/file`
For file upload fields. The extension turns the bytes into a `File` and puts it into the input.
**Response 200** — the file, with `Content-Type` and `X-Filename` header.
**Errors:** 403 if the document isn't attached to any of the user's profiles.

---

## 16. Mapping logs (dashboard)

### 60. `GET /mappings`
Query: `page`, `page_size`, `source_type` (`profile`/`document`), `source_id`, `from`, `to`, `q` (page URL)
**Response 200**
```json
{
  "items": [
    {
      "id": "m-uuid",
      "page_url": "http://mock-portal/candidates/new?step=1",
      "page_title": "Add Candidate",
      "source": { "type": "profile", "id": "p-uuid", "name": "Rahul Shah - candidate" },
      "token_name": "Chrome on work laptop",
      "summary": { "total": 4, "filled": 2, "failed": 1, "skipped": 1, "edited": 1 },
      "confirmed": true,
      "created_at": "2026-12-10T17:12:00Z"
    }
  ],
  "page": 1,
  "page_size": 20,
  "total": 1
}
```
`confirmed: false` means the user mapped but never clicked Fill.

### 61. `GET /mappings/{id}`
**Response 200** — list item above plus per field: the request field (label, type), the proposed value, confidence, method, final value, edited flag and result.

---

## 17. Settings

### 62. `GET /settings`
**Response 200**
```json
{
  "limits": {
    "max_ai_attempts_per_step": 2,
    "max_ai_attempts_per_run": 5,
    "breaker_failures_in_a_row": 3,
    "max_steps_per_run": 200,
    "max_run_minutes": 10,
    "takeover_timeout_minutes": 15,
    "heal_min_confidence": 0.6,
    "pruned_dom_token_budget": 2500
  },
  "ai_providers": [
    { "name": "groq", "role": "primary", "configured": true, "model": "from-env", "last_error": null },
    { "name": "gemini", "role": "fallback", "configured": true, "model": "from-env", "last_error": null }
  ],
  "browser": { "driver": "chromium" }
}
```
API keys are never returned. `configured` only says whether a key exists in `.env`.

### 63. `PATCH /settings`
**Request** — any subset of `limits`
```json
{ "limits": { "max_ai_attempts_per_step": 3, "heal_min_confidence": 0.7 } }
```
A limit sent as `null` clears its saved override, so it falls back to the environment default. Limits left out are unchanged.

**Response 200** — full Settings object.
**Errors:** 422 out of range (e.g. `max_ai_attempts_per_step` must be 0 to 5; 0 turns AI healing off).

---

## 18. Not part of the public API

- **Worker ↔ DB:** the worker claims runs with `SELECT … FOR UPDATE SKIP LOCKED`, writes `run_steps`, `heal_events` and artifact paths, and updates its heartbeat row. No HTTP.
- **Worker ↔ AI:** through the shared `llm.py` module (OpenAI SDK, Groq then Gemini).
- **Scheduler:** APScheduler inside the worker inserts `queued` runs for workflows with `schedule_cron`.
- **noVNC auth check:** `GET /internal/vnc-auth?ticket=…`, only reachable from nginx on the Docker network (`auth_request`), returns 200 or 401.