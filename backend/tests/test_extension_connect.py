import logging
import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import httpx
import pytest
from cryptography.fernet import Fernet
from fastapi import FastAPI
from pydantic import SecretStr
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_app_settings, get_db
from app.config import Settings, get_settings
from app.core.rate_limit import SlidingWindowLimiter
from app.main import create_app
from app.models import ApiToken, User
from app.services import auth as auth_service
from app.services import tokens as tokens_service
from app.services.connect_codes import CODE_TTL, MAX_PENDING_PER_USER, ConnectCodeStore

EMAIL = "demo@autofill.local"
PASSWORD = "demo1234"
SECRET = "test-secret-" + "x" * 32
LOGIN = "/api/auth/login"
TOKENS = "/api/tokens"
ME = "/api/extension/me"
APPROVE = "/api/extension/connect/approve"
EXCHANGE = "/api/extension/connect/exchange"
DEVICE = "Chrome on work laptop"


class FakeClock:
    def __init__(self) -> None:
        self.now = datetime(2026, 12, 10, 17, 30, tzinfo=UTC)

    def __call__(self) -> datetime:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += timedelta(seconds=seconds)


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return get_settings().model_copy(
        update={
            "jwt_secret": SecretStr(SECRET),
            "fernet_key": SecretStr(Fernet.generate_key().decode()),
            "extension_dist_dir": tmp_path / "dist",
        }
    )


@pytest.fixture
async def user(session: AsyncSession) -> User:
    account = User(email=EMAIL, password_hash=auth_service.hash_password(PASSWORD))
    session.add(account)
    await session.flush()
    return account


@pytest.fixture
def clock() -> FakeClock:
    return FakeClock()


@pytest.fixture
def app(session: AsyncSession, settings: Settings, clock: FakeClock) -> FastAPI:
    application = create_app()

    async def _db() -> AsyncIterator[AsyncSession]:
        yield session

    application.state.connect_codes = ConnectCodeStore(clock)
    application.dependency_overrides[get_db] = _db
    application.dependency_overrides[get_app_settings] = lambda: settings
    return application


@pytest.fixture
async def client(app: FastAPI, user: User) -> AsyncIterator[httpx.AsyncClient]:
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as http_client:
        login = await http_client.post(LOGIN, json={"email": user.email, "password": PASSWORD})
        assert login.status_code == 200
        yield http_client


@pytest.fixture
async def anonymous(app: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as http_client:
        yield http_client


async def _approve(client: httpx.AsyncClient, name: str = DEVICE) -> dict[str, Any]:
    response = await client.post(APPROVE, json={"device_name": name})
    assert response.status_code == 200
    body: dict[str, Any] = response.json()
    return body


def _error_code(response: httpx.Response, status: int) -> str:
    assert response.status_code == status
    code: str = response.json()["error"]["code"]
    return code


async def test_connect_flow_end_to_end(
    client: httpx.AsyncClient,
    anonymous: httpx.AsyncClient,
    session: AsyncSession,
    user: User,
    clock: FakeClock,
) -> None:
    approved = await _approve(client)
    assert approved["code"].startswith("cx_")
    assert approved["redirect_url"] == f"/connect-extension/done?code={approved['code']}"
    assert approved["expires_at"].startswith("2026-12-10T17:31:00")

    response = await anonymous.post(EXCHANGE, json={"code": approved["code"]})

    assert response.status_code == 200
    body = response.json()
    assert set(body) == {"token", "token_id", "user"}
    assert body["token"].startswith("af_")
    assert body["user"] == {"id": str(user.id), "email": EMAIL}
    me = await anonymous.get(ME, headers={"Authorization": f"Bearer {body['token']}"})
    assert me.status_code == 200
    assert me.json()["token"]["name"] == DEVICE
    row = await session.get(ApiToken, uuid.UUID(body["token_id"]))
    assert row is not None
    assert row.created_via == "connect"
    assert row.token_hash == tokens_service.hash_token(body["token"])
    assert list(row.scopes) == list(tokens_service.DEFAULT_SCOPES)
    listing = await client.get(TOKENS)
    items = listing.json()["items"]
    assert [(item["id"], item["created_via"]) for item in items] == [(body["token_id"], "connect")]
    assert body["token"] not in listing.text
    assert row.token_hash not in listing.text


async def test_code_works_once(client: httpx.AsyncClient, anonymous: httpx.AsyncClient) -> None:
    code = (await _approve(client))["code"]

    first = await anonymous.post(EXCHANGE, json={"code": code})
    second = await anonymous.post(EXCHANGE, json={"code": code})

    assert first.status_code == 200
    assert _error_code(second, 400) == "invalid_code"


async def test_expired_unknown_and_used_codes_get_the_same_error(
    client: httpx.AsyncClient, anonymous: httpx.AsyncClient, clock: FakeClock
) -> None:
    expired = (await _approve(client))["code"]
    used = (await _approve(client))["code"]
    assert (await anonymous.post(EXCHANGE, json={"code": used})).status_code == 200
    clock.advance(CODE_TTL.total_seconds() + 1)

    bodies = [
        (await anonymous.post(EXCHANGE, json={"code": code})).json()
        for code in (expired, used, "cx_unknown")
    ]

    assert bodies[0]["error"]["code"] == "invalid_code"
    assert bodies[0] == bodies[1] == bodies[2]


async def test_code_is_valid_just_before_it_expires(
    client: httpx.AsyncClient, anonymous: httpx.AsyncClient, clock: FakeClock
) -> None:
    code = (await _approve(client))["code"]
    clock.advance(CODE_TTL.total_seconds() - 1)

    assert (await anonymous.post(EXCHANGE, json={"code": code})).status_code == 200


async def test_exchange_is_rate_limited_after_failures(
    app: FastAPI, client: httpx.AsyncClient, anonymous: httpx.AsyncClient
) -> None:
    app.state.connect_limiter = SlidingWindowLimiter(3, 60)
    code = (await _approve(client))["code"]
    for _ in range(3):
        assert _error_code(await anonymous.post(EXCHANGE, json={"code": "cx_nope"}), 400)

    blocked = await anonymous.post(EXCHANGE, json={"code": code})

    assert _error_code(blocked, 429) == "rate_limited"
    assert blocked.json()["error"]["details"]["retry_after_seconds"] >= 1


async def test_approve_needs_the_session_cookie(anonymous: httpx.AsyncClient) -> None:
    response = await anonymous.post(APPROVE, json={"device_name": DEVICE})

    assert _error_code(response, 401) == "unauthorized"


async def test_approve_rejects_a_foreign_origin_or_referer(client: httpx.AsyncClient) -> None:
    for headers in (
        {"Origin": "http://evil.example"},
        {"Origin": "null"},
        {"Referer": "http://evil.example/page"},
        {"Origin": "http://test", "Referer": "http://evil.example/page"},
    ):
        response = await client.post(APPROVE, json={"device_name": DEVICE}, headers=headers)
        assert _error_code(response, 403) == "forbidden"


async def test_approve_accepts_the_dashboard_origin(client: httpx.AsyncClient) -> None:
    headers = {"Origin": "http://test:8080", "Referer": "http://test:8080/connect-extension"}

    response = await client.post(APPROVE, json={"device_name": DEVICE}, headers=headers)

    assert response.status_code == 200


async def test_configured_dashboard_origin_must_match_exactly(
    app: FastAPI, client: httpx.AsyncClient, settings: Settings
) -> None:
    configured = settings.model_copy(update={"dashboard_origin": "http://localhost:8080/"})
    app.dependency_overrides[get_app_settings] = lambda: configured
    body = {"device_name": DEVICE}

    allowed = await client.post(APPROVE, json=body, headers={"Origin": "http://localhost:8080"})
    denied = await client.post(APPROVE, json=body, headers={"Origin": "http://test"})

    assert allowed.status_code == 200
    assert _error_code(denied, 403) == "forbidden"


@pytest.mark.parametrize("name", ["", "   ", "x" * 101])
async def test_approve_rejects_a_bad_device_name(client: httpx.AsyncClient, name: str) -> None:
    response = await client.post(APPROVE, json={"device_name": name})

    assert _error_code(response, 422) == "validation_error"


async def test_device_name_is_stripped(
    client: httpx.AsyncClient, anonymous: httpx.AsyncClient
) -> None:
    code = (await _approve(client, "  My laptop  "))["code"]

    body = (await anonymous.post(EXCHANGE, json={"code": code})).json()

    listing = await client.get(TOKENS)
    assert listing.json()["items"][0]["id"] == body["token_id"]
    assert listing.json()["items"][0]["name"] == "My laptop"


async def test_exchange_rejects_a_missing_code(anonymous: httpx.AsyncClient) -> None:
    assert _error_code(await anonymous.post(EXCHANGE, json={}), 422) == "validation_error"
    assert _error_code(await anonymous.post(EXCHANGE, json={"code": ""}), 422) == (
        "validation_error"
    )


async def test_deleted_user_cannot_exchange(
    client: httpx.AsyncClient,
    anonymous: httpx.AsyncClient,
    session: AsyncSession,
    user: User,
) -> None:
    code = (await _approve(client))["code"]
    await session.delete(user)
    await session.flush()

    response = await anonymous.post(EXCHANGE, json={"code": code})

    assert _error_code(response, 400) == "invalid_code"
    assert (await session.scalars(select(ApiToken))).all() == []


def test_store_keeps_only_hashes_and_evicts_the_oldest_per_user() -> None:
    clock = FakeClock()
    store = ConnectCodeStore(clock)
    owner, other = uuid.uuid4(), uuid.uuid4()
    other_code = store.issue(other, "other").code
    codes = [store.issue(owner, f"device {n}").code for n in range(MAX_PENDING_PER_USER + 2)]

    assert all(code not in key for key in store._pending for code in codes)
    assert [store.consume(code) is None for code in codes] == [True, True] + [False] * 5
    assert store.consume(other_code) is not None


def test_store_purges_expired_entries_on_each_call() -> None:
    clock = FakeClock()
    store = ConnectCodeStore(clock)
    store.issue(uuid.uuid4(), "a")
    clock.advance(CODE_TTL.total_seconds())

    assert store.consume("cx_other") is None
    assert store._pending == {}


async def test_logs_never_contain_the_code_token_or_hash(
    client: httpx.AsyncClient,
    anonymous: httpx.AsyncClient,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)

    approved = await _approve(client)
    await anonymous.post(EXCHANGE, json={"code": "cx_wrong-code"})
    body = (await anonymous.post(EXCHANGE, json={"code": approved["code"]})).json()

    assert "connect" in caplog.text
    for secret in (
        approved["code"],
        body["token"],
        tokens_service.hash_token(approved["code"]),
        tokens_service.hash_token(body["token"]),
        "cx_wrong-code",
    ):
        assert secret not in caplog.text
