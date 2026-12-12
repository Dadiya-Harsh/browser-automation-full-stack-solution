"""Signed live-view tickets for the noVNC websocket.

A ticket is `lv_<payload>.<signature>`: the payload names the run, says whether the view is
view-only and when it expires; the signature is an HMAC-SHA256 over the payload, keyed from the
app secret. Tickets are not single-use: one websocket reconnects with the same ticket until it
expires. They carry no credentials and are never logged in full.
"""

import base64
import binascii
import hashlib
import hmac
import json
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from app.config import Settings

TICKET_PREFIX = "lv_"
SIGNATURE_SEPARATOR = "."
# Separates this key from the dashboard session tokens that share the same app secret.
KEY_LABEL = b"live-ticket-v1:"
MAX_TICKET_LENGTH = 512


class InvalidTicket(Exception):
    """The ticket is malformed, forged, expired or for another run. `reason` is safe to log."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


@dataclass(frozen=True)
class TicketClaims:
    run_id: uuid.UUID
    view_only: bool
    expires_at: datetime


def _key(settings: Settings) -> bytes:
    secret = settings.jwt_secret.get_secret_value()
    if not secret:
        raise RuntimeError("JWT_SECRET is empty: live tickets cannot be signed")
    return hashlib.sha256(KEY_LABEL + secret.encode()).digest()


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _unb64(text: str) -> bytes:
    padded = text + "=" * (-len(text) % 4)
    return base64.urlsafe_b64decode(padded.encode())


def _sign(payload: str, settings: Settings) -> str:
    return _b64(hmac.new(_key(settings), payload.encode(), hashlib.sha256).digest())


def issue(
    run_id: uuid.UUID, *, view_only: bool, settings: Settings, now: datetime | None = None
) -> tuple[str, datetime]:
    """Return a ticket and its expiry time."""
    expires_at = (now or datetime.now(UTC)) + timedelta(seconds=settings.live_ticket_ttl_seconds)
    claims = {"r": str(run_id), "v": view_only, "e": int(expires_at.timestamp())}
    payload = _b64(json.dumps(claims, separators=(",", ":")).encode())
    return f"{TICKET_PREFIX}{payload}{SIGNATURE_SEPARATOR}{_sign(payload, settings)}", expires_at


def _split(ticket: str) -> tuple[str, str]:
    if not ticket.startswith(TICKET_PREFIX) or len(ticket) > MAX_TICKET_LENGTH:
        raise InvalidTicket("malformed")
    payload, separator, signature = ticket[len(TICKET_PREFIX) :].partition(SIGNATURE_SEPARATOR)
    if not separator or not payload or not signature:
        raise InvalidTicket("malformed")
    return payload, signature


def _read_claims(payload: str) -> TicketClaims:
    try:
        raw = json.loads(_unb64(payload))
        run_id = uuid.UUID(raw["r"])
        view_only, expires = raw["v"], raw["e"]
    except (binascii.Error, ValueError, KeyError, TypeError) as exc:
        raise InvalidTicket("malformed") from exc
    if not isinstance(view_only, bool) or not isinstance(expires, int):
        raise InvalidTicket("malformed")
    return TicketClaims(run_id, view_only, datetime.fromtimestamp(expires, UTC))


def verify(
    ticket: str,
    *,
    settings: Settings,
    run_id: uuid.UUID | None = None,
    now: datetime | None = None,
) -> TicketClaims:
    """Check the signature (constant time), the expiry and, when given, the run."""
    payload, signature = _split(ticket)
    if not hmac.compare_digest(signature.encode(), _sign(payload, settings).encode()):
        raise InvalidTicket("bad_signature")
    claims = _read_claims(payload)
    if claims.expires_at <= (now or datetime.now(UTC)):
        raise InvalidTicket("expired")
    if run_id is not None and claims.run_id != run_id:
        raise InvalidTicket("wrong_run")
    return claims
