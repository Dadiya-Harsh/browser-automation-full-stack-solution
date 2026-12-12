---
name: docs-sync
description: Update README.md, ARCHITECTURE.md, and AGENTS.md to match the current codebase after approval. Use when synchronizing project documentation with code changes.
---

# Docs Sync

Bring the docs in line with the code. Edit existing text; don't rewrite whole files.

1. Check what's actually in the repo: `git ls-files`, `docker-compose.yml`, `.env.example`, `package.json` scripts, `pyproject.toml`, routers in `backend/app/api/`.
2. Compare against `README.md`, `ARCHITECTURE.md` and `AGENTS.md`:
   - Commands that don't exist or have changed
   - Env vars missing from or extra in the README table vs `.env.example`
   - Services, ports and folders that changed
   - Features described as done that aren't, or done but not described
   - The "Repo status" section in `AGENTS.md`: if `docker-compose.yml` and the backend skeleton are committed, propose deleting it
3. Show a list of proposed edits (file, what, why) and wait for my OK.
4. After I approve, make the edits and show `git diff --stat`.

Don't touch `docs/API.md` here. Contract changes go through a separate decision.
