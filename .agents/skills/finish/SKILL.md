---
name: finish
description: Format, test, review, rebase, and squash-merge the current feature worktree into main with user approval. Use when completing a feature worktree.
---

# Finish

Finish the feature in the current worktree.

1. Confirm we're in a worktree on a `feat/*` branch (`git rev-parse --abbrev-ref HEAD`, `git worktree list`). If on `main`, stop and tell me.
2. If there are uncommitted changes, show `git status --short` and ask whether to commit them first (use the /commit steps).
3. **Format changed files.** List files from `git diff --name-only main...HEAD` plus uncommitted ones (`git status --short`). Skip any path containing `.worktrees`, `node_modules`, `dist`, `build`, `.venv`, `alembic`, `.claude` or `.agents`.
   - `.py` files: `ruff format <files>` (fall back to `uvx ruff format <files>`).
   - `.ts`, `.tsx`, `.js`, `.jsx`, `.json`, `.css`, `.md` files: `npx --no-install prettier --write --log-level warn <files>`.
   - If a formatter isn't installed, skip that group and say so. If formatting changed files, show `git diff --stat` and ask whether to commit them (use the /commit steps) before continuing.
4. Run the **test-runner** subagent. If anything failed, show the failures and stop.
5. Run the **code-reviewer** subagent. If there are BLOCKERs, show them and stop.
6. Rebase on main: `git fetch` (if a remote exists) then `git rebase main`. On conflicts, stop, list the files and wait for me.
7. Run the **test-runner** subagent again after the rebase.
8. **Stop for my review.** Show:
   - `git log --oneline main..HEAD`
   - `git diff --stat main...HEAD`
   - The code-reviewer's SHOULD FIX and NIT items
   - A proposed squash commit message (conventional commit format, body listing the main changes)
   Ask: "Merge into main?"
9. Only after I say yes, from the main repo folder:
   ```bash
   git -C <main-repo-path> merge --squash feat/<name>
   git -C <main-repo-path> commit -m "<approved message>"
   ```
   If Alembic reports multiple heads afterwards, tell me (fix with `alembic merge heads`).
10. Ask before cleanup. After I confirm:
   ```bash
   docker compose -p bafs-<name> down -v   # only if its stack exists
   git worktree remove .worktrees/<name>
   git branch -D feat/<name>
   ```
   (`-D` is needed because squash merges don't mark the branch as merged.)
