---
paths: 
  - "tests/**"
  - "backend/tests/**"
  - "**/*.test.ts"
  - "**/*.test.tsx"
  - "**/*.spec.ts"
---

# Testing rules

## Backend (pytest)
- `pytest` + `pytest-asyncio`. Test files `test_<module>.py`, test names `test_<what>_<expected>`.
- API tests use `httpx.AsyncClient` against the app with a real Postgres test DB (Docker), rolled back per test. Don't mock the database.
- Mock the LLM in unit tests with recorded JSON responses. No real AI calls in the default test run; mark live-AI tests `@pytest.mark.live_ai` and skip by default.
- Pruner and healer verification are unit-tested with saved page snapshots (fixtures in `tests/fixtures/pages/`).
- Engine tests run against the mock portal container: v1 must pass with zero AI calls; v2 must heal; the rerun on v2 must make zero AI calls.
- Every bug fix adds a test that fails without the fix.

## Frontend and extension (Vitest + Testing Library)
- Test behavior the user sees (text, roles), not implementation details. Query by role and label, not test IDs, where possible.
- Mock the API at the network layer (MSW), not by mocking hooks.
- Extension fill helpers are tested against small React-controlled input fixtures to prove React state updates.

## General
- Tests are deterministic: no sleeps, no reliance on real time (freeze it), no network to the internet.
- Arrange / act / assert, one behavior per test.
- Don't delete or weaken a failing test to make a change pass. Ask first.
