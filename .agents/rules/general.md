---
trigger: always_on
---

# General rules (all code)

## Naming
- Python: `snake_case` functions and variables, `PascalCase` classes, `UPPER_SNAKE` constants.
- TypeScript: `camelCase` variables and functions, `PascalCase` components, types and interfaces, `UPPER_SNAKE` constants.
- Files: Python `snake_case.py`; React components `PascalCase.tsx`; other TS `camelCase.ts` or `kebab-case.ts`, matching what's already in that folder.
- JSON over the API is `snake_case` everywhere, matching `docs/API.md`. Convert at the API client edge, not inside components.

## Code
- Small functions that do one thing. If a function needs a comment to explain what each part does, split it.
- Comments explain why, not what. No commented-out code.
- No magic numbers or strings: put limits, timeouts and status values in constants, enums or settings.
- Fail loudly: never swallow exceptions with a bare `except` or an empty `catch`.
- No `print` / `console.log` left in committed code. Use the logger.
- Delete dead code instead of leaving it.

## Config and secrets
- All config comes from environment variables through one settings module per app. Never read `os.environ` / `import.meta.env` all over the code.
- Never hard-code keys, passwords, tokens or URLs of real services.
- Never log credentials, tokens, API keys, full profile data or decrypted passwords. Mask them.
- New env var = update `.env.example` and the README env table in the same change.

## Git
- Conventional commits: `feat:`, `fix:`, `refactor:`, `test:`, `docs:`, `chore:`, with a scope when useful, e.g. `feat(healer): verify element type before saving`.
- One logical change per commit.
