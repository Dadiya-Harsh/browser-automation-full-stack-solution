import logging
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from fastapi import FastAPI
from pydantic import SecretStr
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_app_settings, get_db
from app.config import Settings, get_settings
from app.core.rate_limit import SlidingWindowLimiter
from app.db import create_engine
from app.main import _seed_demo_user, create_app
from app.models import User
from app.models.enums import UserRole
from app.services import auth as auth_service

EMAIL = "demo@autofill.local"
PASSWORD = "demo1234"
NEW_PASSWORD = "a-longer-password"
SECRET = "test-secret-" + "x" * 32
LOGIN = "/api/auth/login"
ME = "/api/auth/me"
LOGOUT = "/api/auth/logout"
CHANGE_PASSWORD = "/api/auth/change-password"
EXPIRE_MINUTES = 30


@pytest.fixture
def settings() -> Settings:
    return get_settings().model_copy(
        update={
            "jwt_secret": SecretStr(SECRET),
            "jwt_expire_minutes": EXPIRE_MINUTES,
            "seed_user_email": EMAIL,
            "seed_user_password": SecretStr(PASSWORD),
        }
    )


@pytest.fixture
async def user(session: AsyncSession) -> User:
    account = User(email=EMAIL, password_hash=auth_service.hash_password(PASSWORD))
    session.add(account)
    await session.flush()
    return account


@pytest.fixture
def app(session: AsyncSession, settings: Settings) -> FastAPI:
    application = create_app()

    async def _db() -> AsyncIterator[AsyncSession]:
        yield session

    application.dependency_overrides[get_db] = _db
    application.dependency_overrides[get_app_settings] = lambda: settings
    return application


@pytest.fixture
async def client(app: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as http_client:
        yield http_client


async def _login(client: httpx.AsyncClient, password: str = PASSWORD) -> httpx.Response:
    return await client.post(LOGIN, json={"email": EMAIL, "password": password})


@pytest.mark.usefixtures("user")
async def test_login_sets_http_only_session_cookie_and_returns_user(
    client: httpx.AsyncClient,
) -> None:
    response = await _login(client)

    assert response.status_code == 200
    body = response.json()["user"]
    assert body["email"] == EMAIL
    assert body["role"] == "user"
    assert body["created_at"].endswith("Z")
    cookie = response.headers["set-cookie"].lower()
    assert cookie.startswith("af_session=")
    assert "httponly" in cookie
    assert "samesite=lax" in cookie
    assert "path=/" in cookie
    assert f"max-age={EXPIRE_MINUTES * 60}" in cookie
    assert "secure" not in cookie


@pytest.mark.usefixtures("user")
async def test_login_cookie_is_secure_when_the_setting_is_on(
    client: httpx.AsyncClient, settings: Settings, app: FastAPI
) -> None:
    secure = settings.model_copy(update={"cookie_secure": True})
    app.dependency_overrides[get_app_settings] = lambda: secure

    response = await _login(client)

    assert "secure" in response.headers["set-cookie"].lower()


async def test_me_returns_the_signed_in_user(client: httpx.AsyncClient, user: User) -> None:
    await _login(client)

    response = await client.get(ME)

    assert response.status_code == 200
    assert response.json()["id"] == str(user.id)
    assert response.json()["email"] == EMAIL


@pytest.mark.usefixtures("user")
async def test_login_accepts_email_in_any_case_with_spaces(client: httpx.AsyncClient) -> None:
    response = await client.post(
        LOGIN, json={"email": " Demo@AutoFill.local ", "password": PASSWORD}
    )

    assert response.status_code == 200


@pytest.mark.usefixtures("user")
async def test_wrong_password_and_unknown_email_give_the_same_error(
    client: httpx.AsyncClient,
) -> None:
    wrong_password = await _login(client, "not-the-password")
    unknown_email = await client.post(LOGIN, json={"email": "nobody@x.io", "password": PASSWORD})

    assert wrong_password.status_code == unknown_email.status_code == 401
    assert wrong_password.json() == unknown_email.json()
    assert wrong_password.json()["error"]["code"] == "unauthorized"
    assert "set-cookie" not in wrong_password.headers


async def test_me_without_cookie_is_unauthorized(client: httpx.AsyncClient) -> None:
    response = await client.get(ME)

    assert response.status_code == 401
    assert response.json()["error"]["code"] == "unauthorized"


@pytest.mark.usefixtures("user")
async def test_me_with_tampered_token_is_unauthorized(client: httpx.AsyncClient) -> None:
    await _login(client)
    token = client.cookies["af_session"]
    client.cookies.set("af_session", token[:-3] + ("AAA" if token[-3:] != "AAA" else "BBB"))

    response = await client.get(ME)

    assert response.status_code == 401
    assert response.json()["error"]["code"] == "unauthorized"


async def test_me_with_expired_token_is_unauthorized(
    client: httpx.AsyncClient, user: User, settings: Settings
) -> None:
    long_ago = datetime.now(UTC) - timedelta(minutes=EXPIRE_MINUTES + 1)
    client.cookies.set("af_session", auth_service.create_access_token(user.id, settings, long_ago))

    response = await client.get(ME)

    assert response.status_code == 401


async def test_me_with_token_signed_by_another_secret_is_unauthorized(
    client: httpx.AsyncClient, user: User, settings: Settings
) -> None:
    other = settings.model_copy(update={"jwt_secret": SecretStr("other-secret-" + "y" * 32)})
    client.cookies.set("af_session", auth_service.create_access_token(user.id, other))

    response = await client.get(ME)

    assert response.status_code == 401


async def test_me_for_a_deleted_user_is_unauthorized(
    client: httpx.AsyncClient, user: User, session: AsyncSession
) -> None:
    await _login(client)
    await session.delete(user)
    await session.flush()

    response = await client.get(ME)

    assert response.status_code == 401


@pytest.mark.usefixtures("user")
async def test_logout_clears_the_cookie(client: httpx.AsyncClient) -> None:
    await _login(client)

    response = await client.post(LOGOUT)

    assert response.status_code == 204
    assert "max-age=0" in response.headers["set-cookie"].lower()
    assert (await client.get(ME)).status_code == 401


async def test_logout_without_a_session_is_unauthorized(client: httpx.AsyncClient) -> None:
    assert (await client.post(LOGOUT)).status_code == 401


@pytest.mark.usefixtures("user")
async def test_change_password_stores_a_new_hash_and_login_uses_it(
    client: httpx.AsyncClient, user: User
) -> None:
    await _login(client)

    response = await client.post(
        CHANGE_PASSWORD, json={"current_password": PASSWORD, "new_password": NEW_PASSWORD}
    )

    assert response.status_code == 204
    assert auth_service.verify_password(user.password_hash, NEW_PASSWORD)
    assert (await _login(client, PASSWORD)).status_code == 401
    assert (await _login(client, NEW_PASSWORD)).status_code == 200


@pytest.mark.usefixtures("user")
async def test_change_password_with_wrong_current_password_is_unauthorized(
    client: httpx.AsyncClient, user: User
) -> None:
    await _login(client)
    old_hash = user.password_hash

    response = await client.post(
        CHANGE_PASSWORD, json={"current_password": "wrong-one", "new_password": NEW_PASSWORD}
    )

    assert response.status_code == 401
    assert response.json()["error"]["code"] == "unauthorized"
    assert user.password_hash == old_hash


@pytest.mark.usefixtures("user")
async def test_change_password_rejects_a_new_password_under_eight_characters(
    client: httpx.AsyncClient, user: User
) -> None:
    await _login(client)
    old_hash = user.password_hash

    response = await client.post(
        CHANGE_PASSWORD, json={"current_password": PASSWORD, "new_password": "short12"}
    )

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_error"
    assert user.password_hash == old_hash


async def test_change_password_without_a_session_is_unauthorized(
    client: httpx.AsyncClient,
) -> None:
    response = await client.post(
        CHANGE_PASSWORD, json={"current_password": PASSWORD, "new_password": NEW_PASSWORD}
    )

    assert response.status_code == 401


class FakeClock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


@pytest.mark.usefixtures("user")
async def test_login_is_rate_limited_after_repeated_failures_and_recovers(
    client: httpx.AsyncClient, app: FastAPI
) -> None:
    clock = FakeClock()
    app.state.login_limiter = SlidingWindowLimiter(3, 60, clock)
    for _ in range(3):
        assert (await _login(client, "bad-password")).status_code == 401

    blocked = await _login(client)  # even the right password is refused while limited

    assert blocked.status_code == 429
    assert blocked.json()["error"]["code"] == "rate_limited"
    assert blocked.json()["error"]["details"]["retry_after_seconds"] > 0
    clock.now += 61
    assert (await _login(client)).status_code == 200


@pytest.mark.usefixtures("user")
async def test_successful_login_resets_the_failure_count(
    client: httpx.AsyncClient, app: FastAPI
) -> None:
    app.state.login_limiter = SlidingWindowLimiter(3, 60, FakeClock())
    for _ in range(2):
        await _login(client, "bad-password")
    assert (await _login(client)).status_code == 200

    for _ in range(2):
        assert (await _login(client, "bad-password")).status_code == 401


@pytest.mark.usefixtures("user")
async def test_rate_limit_is_per_email(client: httpx.AsyncClient, app: FastAPI) -> None:
    app.state.login_limiter = SlidingWindowLimiter(1, 60, FakeClock())
    await client.post(LOGIN, json={"email": "a@x.io", "password": "nope-nope"})

    other = await client.post(LOGIN, json={"email": "b@x.io", "password": "nope-nope"})

    assert other.status_code == 401


def test_hash_is_argon2_and_not_the_plaintext() -> None:
    hashed = auth_service.hash_password(PASSWORD)

    assert hashed.startswith("$argon2id$")
    assert PASSWORD not in hashed
    assert auth_service.verify_password(hashed, PASSWORD)
    assert not auth_service.verify_password(hashed, "other")
    assert not auth_service.verify_password("not-a-hash", PASSWORD)


def test_empty_jwt_secret_fails_loudly(settings: Settings) -> None:
    empty = settings.model_copy(update={"jwt_secret": SecretStr("")})

    with pytest.raises(RuntimeError, match="JWT_SECRET"):
        auth_service.decode_access_token("anything", empty)


@pytest.mark.usefixtures("user")
async def test_passwords_never_appear_in_logs(
    client: httpx.AsyncClient, caplog: pytest.LogCaptureFixture, app: FastAPI
) -> None:
    caplog.set_level(logging.DEBUG)
    app.state.login_limiter = SlidingWindowLimiter(1, 60, FakeClock())
    await _login(client, "wrong-secret-1")
    await _login(client, "wrong-secret-2")  # rate limited
    app.state.login_limiter = SlidingWindowLimiter(5, 60, FakeClock())
    await _login(client)
    await client.post(
        CHANGE_PASSWORD, json={"current_password": PASSWORD, "new_password": NEW_PASSWORD}
    )

    logged = caplog.text + "".join(str(record.args) for record in caplog.records)
    token = client.cookies["af_session"]
    for secret in (PASSWORD, NEW_PASSWORD, "wrong-secret-1", "wrong-secret-2", token):
        assert secret not in logged


async def test_seed_creates_the_user_from_settings_once(
    committed_database_settings: Settings, settings: Settings
) -> None:
    engine = create_engine(committed_database_settings)
    try:
        assert await auth_service.seed_demo_user(engine, settings) is True
        assert await auth_service.seed_demo_user(engine, settings) is False
        async with AsyncSession(engine) as db:
            users = (await db.scalars(select(User))).all()
            count = await db.scalar(select(func.count()).select_from(User))
    finally:
        await engine.dispose()

    assert count == 1
    assert users[0].email == EMAIL
    assert users[0].role is UserRole.ADMIN
    assert auth_service.verify_password(users[0].password_hash, PASSWORD)


@pytest.mark.parametrize("blank", [{"seed_user_password": SecretStr("")}, {"seed_user_email": ""}])
async def test_seed_is_skipped_with_an_error_when_a_value_is_empty(
    committed_database_settings: Settings,
    settings: Settings,
    caplog: pytest.LogCaptureFixture,
    blank: dict[str, object],
) -> None:
    engine = create_engine(committed_database_settings)
    try:
        with caplog.at_level(logging.ERROR):
            assert (
                await auth_service.seed_demo_user(engine, settings.model_copy(update=blank))
                is False
            )
        async with AsyncSession(engine) as db:
            count = await db.scalar(select(func.count()).select_from(User))
    finally:
        await engine.dispose()

    assert count == 0
    assert any(record.levelno == logging.ERROR for record in caplog.records)
    assert PASSWORD not in caplog.text


async def test_seed_never_logs_the_password(
    committed_database_settings: Settings,
    settings: Settings,
    caplog: pytest.LogCaptureFixture,
) -> None:
    engine = create_engine(committed_database_settings)
    try:
        with caplog.at_level(logging.DEBUG):
            await auth_service.seed_demo_user(engine, settings)
    finally:
        await engine.dispose()

    assert PASSWORD not in caplog.text


async def test_seed_leaves_an_existing_user_untouched(
    committed_database_settings: Settings, settings: Settings
) -> None:
    engine = create_engine(committed_database_settings)
    try:
        async with AsyncSession(engine) as db:
            db.add(User(email=EMAIL, password_hash="custom-hash"))
            await db.commit()
        assert await auth_service.seed_demo_user(engine, settings) is False
        async with AsyncSession(engine) as db:
            stored = await db.scalar(select(User))
    finally:
        await engine.dispose()

    assert stored is not None
    assert stored.password_hash == "custom-hash"


@pytest.mark.parametrize("enabled", [True, False])
async def test_lifespan_seeds_only_when_enabled(
    settings: Settings, app: FastAPI, monkeypatch: pytest.MonkeyPatch, enabled: bool
) -> None:
    calls: list[FastAPI] = []

    async def record(target: FastAPI) -> None:
        calls.append(target)

    monkeypatch.setattr(
        "app.main.get_settings", lambda: settings.model_copy(update={"seed_demo_user": enabled})
    )
    monkeypatch.setattr("app.main._seed_demo_user", record)

    async with app.router.lifespan_context(app):
        pass

    assert bool(calls) is enabled


async def test_startup_seed_survives_an_unreachable_database(
    settings: Settings, app: FastAPI, caplog: pytest.LogCaptureFixture
) -> None:
    app.state.engine = create_engine(settings.model_copy(update={"db_port": 1}))
    try:
        await _seed_demo_user(app)
    finally:
        await app.state.engine.dispose()

    assert "could not seed the demo user" in caplog.text
