---
description: Write a conventional commit message for the staged/changed files and commit after my OK
argument-hint: [optional hint about the change]
---

Prepare a commit. Hint from me (may be empty): $ARGUMENTS

1. Show `git status --short`. If nothing is staged, propose which files to stage (group related changes; never stage `.env`, secrets, `.worktrees/`, build output or large binaries) and ask.
2. Read the staged diff (`git diff --staged`).
3. Write a message:
   - Subject: `<type>(<scope>): <summary>`, max 72 chars, imperative mood. Types: feat, fix, refactor, test, docs, chore, perf, build, ci.
   - Body (only if useful): 2–5 bullets on what changed and why.
   - No made-up details. No ticket numbers unless I gave one.
4. Show the message and ask "Commit with this?"
5. Only after I say yes: `git commit -m "<subject>" -m "<body>"`. Then show `git log --oneline -1`.

If the diff mixes unrelated changes, suggest splitting it into separate commits instead.
