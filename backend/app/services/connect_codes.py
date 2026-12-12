"""Pending one-time codes for the "Connect extension" flow.

Codes live in memory inside the single backend process (the backend runs one uvicorn process),
so no table or migration is needed. A backend restart drops every pending code. That is fine for
a code that lives 60 seconds: the user just clicks Allow again.

Only the SHA-256 of a code is kept, never the code itself.
"""

import secrets
import threading
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from app.services.tokens import hash_token

CODE_PREFIX = "cx_"
CODE_SECRET_BYTES = 32
CODE_TTL = timedelta(seconds=60)
# Caps memory: a user who keeps clicking Allow only keeps their newest codes.
MAX_PENDING_PER_USER = 5


def utc_now() -> datetime:
    return datetime.now(UTC)


@dataclass(frozen=True)
class PendingCode:
    user_id: uuid.UUID
    device_name: str
    expires_at: datetime


@dataclass(frozen=True)
class IssuedCode:
    code: str
    expires_at: datetime


class ConnectCodeStore:
    def __init__(self, clock: Callable[[], datetime] = utc_now) -> None:
        self._clock = clock
        self._lock = threading.Lock()
        # Insertion order is issue order, which the per-user eviction relies on.
        self._pending: dict[str, PendingCode] = {}

    def issue(self, user_id: uuid.UUID, device_name: str) -> IssuedCode:
        code = CODE_PREFIX + secrets.token_urlsafe(CODE_SECRET_BYTES)
        expires_at = self._clock() + CODE_TTL
        with self._lock:
            self._purge_expired()
            self._evict_oldest_for(user_id)
            self._pending[hash_token(code)] = PendingCode(user_id, device_name, expires_at)
        return IssuedCode(code=code, expires_at=expires_at)

    def consume(self, code: str) -> PendingCode | None:
        """Remove and return the code's entry, or None when unknown, used or expired."""
        with self._lock:
            self._purge_expired()
            return self._pending.pop(hash_token(code), None)

    def _purge_expired(self) -> None:
        now = self._clock()
        for key in [key for key, entry in self._pending.items() if entry.expires_at <= now]:
            del self._pending[key]

    def _evict_oldest_for(self, user_id: uuid.UUID) -> None:
        mine = [key for key, entry in self._pending.items() if entry.user_id == user_id]
        for key in mine[: max(0, len(mine) - MAX_PENDING_PER_USER + 1)]:
            del self._pending[key]
