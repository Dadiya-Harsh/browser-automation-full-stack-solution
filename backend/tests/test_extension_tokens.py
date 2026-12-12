import io
import logging
import uuid
import zipfile
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Annotated, Any

import httpx
import pytest
from cryptography.fernet import Fernet
from fastapi import Depends, FastAPI
from pydantic import SecretStr
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import ExtensionAuth, get_app_settings, get_db, require_scope
from app.config import Settings, get_settings
from app.main import create_app
from app.models import ApiToken, User
from app.services import auth as auth_service
from app.services import tokens as tokens_service

EMAIL = "demo@autofill.local"
PASSWORD = "demo1234"
SECRET = "test-secret-" + "x" * 32
LOGIN = "/api/auth/login"
TOKENS = "/api/tokens"
ME = "/api/extension/me"
STATUS = "/api/extension/status"
PACKAGE = "/api/extension/package"
SCOPED = "/api/extension/test-scoped"
ADMIN_SCOPE = "admin:everything"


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
def app(session: AsyncSession, settings: Settings) -> FastAPI:
    application = create_app()

    async def _db() -> AsyncIterator[AsyncSession]:
        yield session

    # A route that needs a scope no token has, to prove the 403 path of `require_scope`.
    @application.get(SCOPED)
    async def scoped(
        _auth: Annotated[ExtensionAuth, Depends(require_scope(ADMIN_SCOPE))],
    ) -> dict[str, bool]:
        return {"ok": True}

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


async def _create(client: httpx.AsyncClient, name: str = "Chrome on laptop") -> dict[str, Any]:
    response = await client.post(TOKENS, json={"name": name})
    assert response.status_code == 201
    body: dict[str, Any] = response.json()
    return body


def _bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _error_code(response: httpx.Response, status: int) -> str:
    assert response.status_code == status
    code: str = response.json()["error"]["code"]
    return code


async def test_create_returns_plain_token_once_and_stores_only_its_hash(
    client: httpx.AsyncClient, session: AsyncSession
) -> None:
    body = await _create(client)

    assert body["token"].startswith("af_")
    assert body["token"].startswith(body["prefix"])
    assert body["scopes"] == ["profiles:read", "mappings:write", "documents:read"]
    row = await session.get(ApiToken, uuid.UUID(body["id"]))
    assert row is not None
    assert row.token_hash == tokens_service.hash_token(body["token"])
    assert body["token"] not in {row.token_hash, row.prefix, row.name}
    assert len(row.token_hash) == 64


async def test_tokens_are_unique(client: httpx.AsyncClient) -> None:
    first = await _create(client)
    second = await _create(client)

    assert first["token"] != second["token"]


async def test_list_never_returns_the_secret_or_hash(client: httpx.AsyncClient) -> None:
    created = await _create(client)

    response = await client.get(TOKENS)

    assert response.status_code == 200
    items = response.json()["items"]
    assert len(items) == 1
    assert set(items[0]) == {
        "id",
        "name",
        "prefix",
        "scopes",
        "created_via",
        "last_used_at",
        "created_at",
    }
    assert items[0]["created_via"] == "manual"
    assert created["token"] not in response.text
    assert tokens_service.hash_token(created["token"]) not in response.text


async def test_create_rejects_blank_name(client: httpx.AsyncClient) -> None:
    response = await client.post(TOKENS, json={"name": ""})

    assert _error_code(response, 422) == "validation_error"


async def test_token_routes_need_the_session_cookie(
    anonymous: httpx.AsyncClient, client: httpx.AsyncClient
) -> None:
    created = await _create(client)

    assert _error_code(await anonymous.get(TOKENS), 401) == "unauthorized"
    assert _error_code(await anonymous.post(TOKENS, json={"name": "x"}), 401) == "unauthorized"
    # A token can't manage tokens: the dashboard routes accept the cookie only.
    bearer = await anonymous.get(TOKENS, headers=_bearer(created["token"]))
    assert _error_code(bearer, 401) == "unauthorized"


async def test_me_returns_user_and_token_info(
    client: httpx.AsyncClient, anonymous: httpx.AsyncClient, user: User
) -> None:
    created = await _create(client)

    response = await anonymous.get(ME, headers=_bearer(created["token"]))

    assert response.status_code == 200
    assert response.json() == {
        "user": {"id": str(user.id), "email": EMAIL},
        "token": {
            "id": created["id"],
            "name": "Chrome on laptop",
            "scopes": created["scopes"],
        },
    }


async def test_using_a_token_sets_last_used_at(
    client: httpx.AsyncClient, anonymous: httpx.AsyncClient
) -> None:
    created = await _create(client)
    assert (await client.get(TOKENS)).json()["items"][0]["last_used_at"] is None

    await anonymous.get(ME, headers=_bearer(created["token"]))

    assert (await client.get(TOKENS)).json()["items"][0]["last_used_at"] is not None


async def test_revoked_token_gets_401_on_next_use(
    client: httpx.AsyncClient, anonymous: httpx.AsyncClient
) -> None:
    created = await _create(client)
    assert (await anonymous.get(ME, headers=_bearer(created["token"]))).status_code == 200

    revoke = await client.delete(f"{TOKENS}/{created['id']}")

    assert revoke.status_code == 204
    after = await anonymous.get(ME, headers=_bearer(created["token"]))
    assert _error_code(after, 401) == "unauthorized"
    assert (await client.get(TOKENS)).json()["items"] == []


async def test_revoke_unknown_token_is_404(client: httpx.AsyncClient) -> None:
    response = await client.delete(f"{TOKENS}/{uuid.uuid4()}")

    assert _error_code(response, 404) == "not_found"


async def test_revoke_other_users_token_is_404(
    client: httpx.AsyncClient, session: AsyncSession
) -> None:
    other = User(email="other@example.com", password_hash="x")
    session.add(other)
    await session.flush()
    foreign = ApiToken(
        user_id=other.id,
        name="theirs",
        prefix="af_xxxx",
        token_hash=tokens_service.hash_token("af_theirs"),
        scopes=[],
    )
    session.add(foreign)
    await session.flush()

    response = await client.delete(f"{TOKENS}/{foreign.id}")

    assert _error_code(response, 404) == "not_found"
    assert (await client.get(TOKENS)).json()["items"] == []


@pytest.mark.parametrize(
    "headers",
    [
        {},
        {"Authorization": "Bearer"},
        {"Authorization": "Bearer "},
        {"Authorization": "Basic abc"},
        {"Authorization": "Bearer af_not-a-real-token"},
    ],
)
async def test_missing_or_wrong_token_is_401(
    anonymous: httpx.AsyncClient, headers: dict[str, str]
) -> None:
    response = await anonymous.get(ME, headers=headers)

    assert _error_code(response, 401) == "unauthorized"


async def test_bearer_route_rejects_the_session_cookie(client: httpx.AsyncClient) -> None:
    response = await client.get(ME)

    assert _error_code(response, 401) == "unauthorized"


async def test_cookie_routes_reject_bearer(
    client: httpx.AsyncClient, anonymous: httpx.AsyncClient
) -> None:
    created = await _create(client)

    for path in (STATUS, PACKAGE):
        response = await anonymous.get(path, headers=_bearer(created["token"]))
        assert _error_code(response, 401) == "unauthorized"


async def test_missing_scope_is_403(
    client: httpx.AsyncClient, anonymous: httpx.AsyncClient
) -> None:
    created = await _create(client)

    response = await anonymous.get(SCOPED, headers=_bearer(created["token"]))

    assert _error_code(response, 403) == "forbidden"
    assert created["token"] not in response.text


async def test_error_bodies_never_echo_the_token(anonymous: httpx.AsyncClient) -> None:
    secret = "af_this-secret-must-not-come-back"

    response = await anonymous.get(ME, headers=_bearer(secret))

    assert secret not in response.text


async def test_status_reflects_recent_use(
    client: httpx.AsyncClient, anonymous: httpx.AsyncClient, session: AsyncSession
) -> None:
    assert (await client.get(STATUS)).json() == {
        "connected": False,
        "last_seen_at": None,
        "active_tokens": 0,
    }
    created = await _create(client)
    idle = (await client.get(STATUS)).json()
    assert idle["connected"] is False
    assert idle["active_tokens"] == 1

    await anonymous.get(ME, headers=_bearer(created["token"]))

    seen = (await client.get(STATUS)).json()
    assert seen["connected"] is True
    assert seen["last_seen_at"] is not None

    row = await session.get(ApiToken, uuid.UUID(created["id"]))
    assert row is not None
    row.last_used_at = datetime.now(UTC) - timedelta(minutes=11)
    await session.flush()
    stale = (await client.get(STATUS)).json()
    assert stale["connected"] is False
    assert stale["last_seen_at"] is not None


async def test_package_is_404_without_a_build(client: httpx.AsyncClient) -> None:
    response = await client.get(PACKAGE)

    assert _error_code(response, 404) == "not_found"


async def test_package_returns_the_build_as_a_zip(
    client: httpx.AsyncClient, settings: Settings
) -> None:
    dist = settings.extension_dist_dir
    (dist / "assets").mkdir(parents=True)
    (dist / "manifest.json").write_text('{"name": "x"}')
    (dist / "assets" / "options.js").write_text("console.log(1)")

    response = await client.get(PACKAGE)

    assert response.status_code == 200
    assert response.headers["content-type"] == "application/zip"
    assert response.headers["content-disposition"] == (
        'attachment; filename="autofill-agent-extension.zip"'
    )
    with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
        assert sorted(archive.namelist()) == ["assets/options.js", "manifest.json"]


async def test_package_needs_the_session_cookie(anonymous: httpx.AsyncClient) -> None:
    assert _error_code(await anonymous.get(PACKAGE), 401) == "unauthorized"


async def test_token_is_never_logged(
    client: httpx.AsyncClient,
    anonymous: httpx.AsyncClient,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)

    created = await _create(client)
    await anonymous.get(ME, headers=_bearer(created["token"]))
    await anonymous.get(ME, headers=_bearer("af_wrong-token-value"))
    await client.delete(f"{TOKENS}/{created['id']}")

    assert created["token"] not in caplog.text
    assert tokens_service.hash_token(created["token"]) not in caplog.text
    assert "af_wrong-token-value" not in caplog.text


async def test_create_rejects_whitespace_only_name(client: httpx.AsyncClient) -> None:
    response = await client.post(TOKENS, json={"name": "   "})

    assert _error_code(response, 422) == "validation_error"


async def test_create_strips_the_name(client: httpx.AsyncClient) -> None:
    body = await _create(client, name="  Work laptop  ")

    assert body["name"] == "Work laptop"


async def test_package_zip_has_manifest_at_the_archive_root(
    client: httpx.AsyncClient, settings: Settings
) -> None:
    dist = settings.extension_dist_dir
    dist.mkdir(parents=True)
    (dist / "manifest.json").write_text('{"name": "x"}')

    response = await client.get(PACKAGE)

    with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
        assert "manifest.json" in archive.namelist()


async def test_unused_tokens_leave_status_not_connected(client: httpx.AsyncClient) -> None:
    await _create(client)
    await _create(client, name="Second")

    body = (await client.get(STATUS)).json()

    assert body == {"connected": False, "last_seen_at": None, "active_tokens": 2}


async def test_revoke_during_a_bearer_request_is_not_a_500(
    client: httpx.AsyncClient,
    anonymous: httpx.AsyncClient,
    session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    created = await _create(client)
    original = tokens_service._stamp_last_used

    async def revoke_then_stamp(db: AsyncSession, token_id: uuid.UUID) -> None:
        await client.delete(f"{TOKENS}/{created['id']}")
        await original(db, token_id)

    monkeypatch.setattr(tokens_service, "_stamp_last_used", revoke_then_stamp)

    response = await anonymous.get(ME, headers=_bearer(created["token"]))

    assert response.status_code != 500
    assert await session.get(ApiToken, uuid.UUID(created["id"])) is None
    monkeypatch.undo()
    assert _error_code(await anonymous.get(ME, headers=_bearer(created["token"])), 401)


@pytest.mark.parametrize(
    ("age", "restamped"),
    [(timedelta(seconds=5), False), (timedelta(minutes=5), True)],
)
async def test_last_used_is_only_restamped_when_stale(
    client: httpx.AsyncClient,
    anonymous: httpx.AsyncClient,
    session: AsyncSession,
    age: timedelta,
    restamped: bool,
) -> None:
    created = await _create(client)
    row = await session.get(ApiToken, uuid.UUID(created["id"]))
    assert row is not None
    previous = datetime.now(UTC) - age
    row.last_used_at = previous
    await session.flush()

    await anonymous.get(ME, headers=_bearer(created["token"]))

    await session.refresh(row)
    assert row.last_used_at is not None
    assert (row.last_used_at != previous) is restamped
