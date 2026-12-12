---
name: feature
description: Start a new feature in its own git worktree and draft an implementation plan. Use when beginning work on a new feature branch.
---

# Feature

Start a new feature: (the text the user typed after the slash command; may be empty)

The first word is the feature name (kebab-case). Anything after it describes the feature.

1. Check `git status`. If `main` has uncommitted changes, stop and tell me.
2. Create the worktree and branch from `main`:
   ```bash
   git worktree add .worktrees/<name> -b feat/<name> main
   ```
3. Copy `.env` into the worktree, then append a unique compose project name and ports so it doesn't clash with other stacks:
   ```bash
   cp .env .worktrees/<name>/.env
   ```
   Add to `.worktrees/<name>/.env`: `COMPOSE_PROJECT_NAME=bafs-<name>`, and `FRONTEND_PORT` / `PORTAL_PORT` set to the next free pair after 8080 / 8090 (check other worktrees' `.env` files). If `.env` doesn't exist in main, tell me and continue.
4. Write a short plan for the feature:
   - Goal in one sentence.
   - Which parts of `docs/API.md` / `ARCHITECTURE.md` / the build plan it touches (read only those parts).
   - Files to create or change.
   - Checklist of steps, each small enough to test.
   - Tests that prove it works.
   - Anything that needs my decision (schema change, docs/API.md change, new dependency, new extension permission).
5. Stop. Show me the plan and tell me to open a new Antigravity session in `.worktrees/<name>` to build it. Don't write feature code in this session.
