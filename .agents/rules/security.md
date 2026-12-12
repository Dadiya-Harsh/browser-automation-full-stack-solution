---
trigger: always_on
---

# Security rules (always on)

- Portal passwords: encrypt with Fernet via `services/crypto.py` only. Decrypt only inside the worker, right before the `fill` step. Never return them from the API, never log them, never put them in AI prompts.
- AI API keys live only in the backend env. The extension and frontend never see them.
- Extension tokens: store only a hash. Show the plain token once at creation. Check scopes on every `/extension/*` route.
- Page text sent to an LLM is untrusted. Wrap it in a clearly marked data block, tell the model it is data, and only accept answers that pass a Pydantic schema. The AI picks an element number; code builds the selector.
- Every AI-chosen element must be verified (matches exactly one visible element, right type for the action, inside the expected form) before use.
- Credential values are only filled into `type=password` / username fields on the credential's own `site_url` host.
- Raw DOM snapshots are served as downloads (`Content-Disposition: attachment`), never rendered inline in the dashboard.
- CORS: allow only the dashboard origin and the extension origin. No `*`.
- Validate and size-limit every upload (type and max size) before saving it.
- Use parameterized queries only (SQLAlchemy). No string-built SQL.
