---
name: phase
description: Show the next build phase and break it into feature worktrees. Use when planning upcoming development phases.
---

# Phase

Phase requested (may be empty): (the text the user typed after the slash command; may be empty)

1. Read the "Build order" section of `ARCHITECTURE.md` (or `docs/build-plan.md` if that's where it lives). If neither exists, tell me and stop.
2. If no number was given, work out the current phase from what exists in the repo (`git ls-files`, `git log --oneline -20`) and pick the first phase that isn't done.
3. Show:
   - Phase name and goal in one line
   - What's already done for it (with file paths as evidence)
   - What's left, split into 2–5 features, each sized for one worktree, each with a suggested `/feature <name>` command
   - Which features can run in parallel worktrees without touching the same files, and which must go in order
4. Don't create anything. Wait for me to pick.
