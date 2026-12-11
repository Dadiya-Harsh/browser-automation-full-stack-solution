# Requirements

Our own summary of the assessment brief (MokshTech, Full Stack AI Developer, Assignment 04: AI-assisted browser automation and context-aware form extension). The original brief is confidential and is not stored in this repo.

Each requirement has an ID so features, tests and reviews can point to it. "Covered by" names the build-plan phase or feature that delivers it.

## The problem

Ops teams repeat the same multi-step work on third-party web portals every day: logging in, moving through dynamic pages, uploading files, filling long forms from messy documents (resumes, invoices, spreadsheets) and exporting results.

- Plain scripted automation breaks as soon as a site's UI changes.
- Letting an AI agent drive every click is too slow, too costly and too unpredictable for production.

The goal is a system that sits between the two: deterministic by default, with AI used only to recover from breakage, plus a browser extension that helps people fill forms on live pages.

## What to build

Two parts that share one backend:

1. A browser automation backend that runs complex multi-step workflows and recovers when page elements change.
2. A Chrome extension that understands the form on the current page and fills it from a document or profile stored in the backend.

Plus a web dashboard to control and inspect everything, and a database that stores it.

---

## Functional requirements

### Automation backend

| ID | Requirement | Covered by |
|---|---|---|
| R1 | Automate realistic, non-trivial flows, including: login with the session kept between runs; dynamic loading and SPA state changes; nested frames and modals; multi-page forms; file uploads and downloads; extracting data across paginated lists | Phase 4 `actions`, `worker-loop`; Phase 2 mock portal |
| R2 | Run workflows deterministically by default. Don't call an LLM for every action | Phase 4 |
| R3 | Call AI only to repair or adapt when something breaks: a selector stops matching, the layout shifts, or an unexpected modal appears | Phase 5 `healer` (selector mode and modal mode) |
| R4 | Save the repaired step so future runs use the fix without calling AI again | Phase 5 `healer`, `modal_handlers` |
| R5 | Guard against runaway behaviour, e.g. a circuit breaker after repeated failures | Phase 5 `guards-breaker` |
| R6 | Let a run pause so a human can take over when automation gets stuck, then continue | Phase 6 `live-takeover` |

### Browser extension

| ID | Requirement | Covered by |
|---|---|---|
| R7 | A Chrome extension (Manifest V3 is fine) that talks to our backend | Phase 8 `ext-shell`, `ext-tokens-connect` |
| R8 | When a form is open, inspect its fields: labels, input types, placeholders and the surrounding page context | Phase 8 `ext-scan-map` |
| R9 | Map the fields against a source the user selects, either a document (e.g. invoice PDF, vendor sheet) or a profile (e.g. candidate profile) stored in the backend | Phase 8 `ext-scan-map` (profile or document source) |
| R10 | Inject the right values, including tricky inputs: dropdowns, date pickers, and controlled inputs in React/Angular multi-step forms | Phase 8 `ext-fill` |
| R11 | Show the AI-mapped values in the popup or side panel so the user can review and edit them before confirming the fill | Phase 8 `ext-scan-map`, `ext-fill` |

### Dashboard and persistence

| ID | Requirement | Covered by |
|---|---|---|
| R12 | A web dashboard to manage source documents and profiles | Phase 3, Phase 7 `dashboard-data` |
| R13 | Trigger automation runs manually or on a schedule | Phase 4 `workflows-api`, `worker-loop`; Phase 7 |
| R14 | Inspect a step-by-step timeline for each run | Phase 4 `runs-api`; Phase 7 `dashboard-runs` |
| R15 | View captured artifacts: screenshots on failure, downloaded files, execution traces | Phase 4; Phase 7 `dashboard-runs` |
| R16 | Store in a database: workflows, step definitions, healed-selector history, run states, extension mapping logs | Phase 1 `db-schema` and later phases |

---

## Non-functional requirements

| ID | Requirement | Covered by |
|---|---|---|
| N1 | Raw HTML is too big for free-tier LLMs (Groq, OpenRouter, Gemini free tier). Prune the DOM or accessibility tree so the AI sees only what it needs and still reasons accurately | Phase 5 `pruner` |
| N2 | Concurrent runs execute in isolated browser contexts. No cookies or state leak between jobs | Phase 4 `worker-loop` (context per run) |
| N3 | Every failed or self-healed step captures diagnostics: DOM snapshot, screenshot, error reason, AI repair diff, so an engineer can audit what happened | Phase 4 artifacts, Phase 5 `heal_events` |

## Constraints

| ID | Constraint |
|---|---|
| C1 | Don't target live production sites that use anti-bot protection or CAPTCHAs |
| C2 | Use public automation sandboxes or our own mock portal. Suggested: The Internet (herokuapp), SauceDemo, OWASP Juice Shop (can run locally in Docker) |
| C3 | Combining flows across those sites or building a local multi-page mock portal is encouraged, to show both the automation and the extension |
| C4 | Free-tier AI providers only |

---

## Deliverables

| ID | Deliverable | Covered by |
|---|---|---|
| D1 | Working system that runs locally: automation backend, dashboard, database, and a loadable extension (`manifest.json` + source) | All phases |
| D2 | Optional live deployment of dashboard and backend on a free or basic host, keeping in mind that the automation runner needs headless browser support | Stretch goal |
| D3 | `ARCHITECTURE.md` explaining: the DOM pruning strategy; the deterministic-vs-AI healing lifecycle; how the extension reliably fills inputs in reactive frameworks | Phase 10 `docs` |
| D4 | `ARCHITECTURE.md` also covering security: credential storage, extension permissions, prompt injection through malicious page text | Phase 10 `docs` |
| D5 | Demo with fault injection: a workflow succeeds; then a selector or field is broken on purpose; the system self-heals or flags it for human takeover | Phase 10 `demo-release` |

---

## How we check ourselves

- Every feature plan names the requirement IDs it covers.
- `code-reviewer` flags work that doesn't trace back to an ID (possible scope creep).
- Before submission, walk this file top to bottom and confirm each ID against the running system and the demo video.