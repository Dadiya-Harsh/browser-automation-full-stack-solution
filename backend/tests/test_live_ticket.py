import uuid
from datetime import UTC, datetime, timedelta

import pytest
from pydantic import SecretStr

from app.config import Settings, get_settings
from app.services import live_ticket
from app.services.live_ticket import InvalidTicket

NOW = datetime(2026, 12, 10, 17, 0, tzinfo=UTC)


@pytest.fixture
def settings() -> Settings:
    return get_settings().model_copy(
        update={"jwt_secret": SecretStr("s" * 40), "live_ticket_ttl_seconds": 300}
    )


def test_ticket_round_trips_run_view_flag_and_expiry(settings: Settings) -> None:
    run_id = uuid.uuid4()

    ticket, expires_at = live_ticket.issue(run_id, view_only=True, settings=settings, now=NOW)
    claims = live_ticket.verify(ticket, settings=settings, run_id=run_id, now=NOW)

    assert ticket.startswith("lv_")
    assert expires_at == NOW + timedelta(seconds=300)
    assert (claims.run_id, claims.view_only, claims.expires_at) == (run_id, True, expires_at)


def test_ticket_is_not_single_use(settings: Settings) -> None:
    run_id = uuid.uuid4()
    ticket, _ = live_ticket.issue(run_id, view_only=False, settings=settings, now=NOW)

    for _ in range(3):
        assert live_ticket.verify(ticket, settings=settings, now=NOW).view_only is False


def test_expired_ticket_is_rejected(settings: Settings) -> None:
    ticket, expires_at = live_ticket.issue(uuid.uuid4(), view_only=True, settings=settings, now=NOW)

    with pytest.raises(InvalidTicket) as raised:
        live_ticket.verify(ticket, settings=settings, now=expires_at)

    assert raised.value.reason == "expired"


def test_ticket_for_another_run_is_rejected(settings: Settings) -> None:
    ticket, _ = live_ticket.issue(uuid.uuid4(), view_only=True, settings=settings, now=NOW)

    with pytest.raises(InvalidTicket) as raised:
        live_ticket.verify(ticket, settings=settings, run_id=uuid.uuid4(), now=NOW)

    assert raised.value.reason == "wrong_run"


def test_tampering_with_the_view_only_flag_breaks_the_signature(settings: Settings) -> None:
    run_id = uuid.uuid4()
    ticket, _ = live_ticket.issue(run_id, view_only=True, settings=settings, now=NOW)
    forged, _ = live_ticket.issue(run_id, view_only=False, settings=settings, now=NOW)
    payload = forged.split(".")[0]
    signature = ticket.split(".")[1]

    with pytest.raises(InvalidTicket) as raised:
        live_ticket.verify(f"{payload}.{signature}", settings=settings, now=NOW)

    assert raised.value.reason == "bad_signature"


def test_ticket_signed_with_another_secret_is_rejected(settings: Settings) -> None:
    ticket, _ = live_ticket.issue(uuid.uuid4(), view_only=True, settings=settings, now=NOW)
    other = settings.model_copy(update={"jwt_secret": SecretStr("o" * 40)})

    with pytest.raises(InvalidTicket):
        live_ticket.verify(ticket, settings=other, now=NOW)


@pytest.mark.parametrize("ticket", ["", "lv_", "lv_abc", "nope.nope", "lv_a.b.c", "x" * 600])
def test_malformed_tickets_are_rejected(settings: Settings, ticket: str) -> None:
    with pytest.raises(InvalidTicket):
        live_ticket.verify(ticket, settings=settings, now=NOW)


def test_empty_secret_refuses_to_sign(settings: Settings) -> None:
    empty = settings.model_copy(update={"jwt_secret": SecretStr("")})

    with pytest.raises(RuntimeError, match="JWT_SECRET"):
        live_ticket.issue(uuid.uuid4(), view_only=True, settings=empty)
