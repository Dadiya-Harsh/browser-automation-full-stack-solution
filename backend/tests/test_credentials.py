import logging
import uuid
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

import httpx
import pytest
from cryptography.fernet import Fernet
from fastapi import FastAPI
from pydantic import SecretStr
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_app_settings, get_db
from app.config import Settings, get_settings
from app.engine.browser import session_path
from app.main import create_app
from app.models import Credential, User, Workflow
from app.services import auth as auth_service
from app.services import crypto

EMAIL = "demo@autofill.local"
PASSWORD = "demo1234"
SECRET = "test-secret-" + "x" * 32
LOGIN = "/api/auth/login"
URL = "/api/credentials"
PORTAL_PASSWORD = "Sup3r-Secret-Portal-Pw"
OTHER_PASSWORD = "An0ther-Secret-Pw"
SESSION_PATH = "/artifacts/sessions/c.json"
PAYLOAD = {
    "name": "Mock portal admin",
    "site_url": "http://mock-portal",
    "username": "admin",
    "password": PORTAL_PASSWORD,
}


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return get_settings().model_copy(
        update={
            "jwt_secret": SecretStr(SECRET),
            "fernet_key": SecretStr(Fernet.generate_key().decode()),
            "artifacts_dir": tmp_path,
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


async def _create(client: httpx.AsyncClient, **overrides: Any) -> dict[str, Any]:
    response = await client.post(URL, json={**PAYLOAD, **overrides})
    assert response.status_code == 201
    body: dict[str, Any] = response.json()
    return body


async def _row(session: AsyncSession, credential_id: str) -> Credential:
    row = await session.get(Credential, uuid.UUID(credential_id))
    assert row is not None
    await session.refresh(row)
    return row


def _assert_error(response: httpx.Response, status: int, code: str) -> dict[str, Any]:
    assert response.status_code == status
    error: dict[str, Any] = response.json()["error"]
    assert error["code"] == code
    return error


async def test_create_returns_credential_without_password(client: httpx.AsyncClient) -> None:
    response = await client.post(URL, json=PAYLOAD)

    assert response.status_code == 201
    body = response.json()
    assert body["name"] == PAYLOAD["name"]
    assert body["site_url"] == PAYLOAD["site_url"]
    assert body["username"] == "admin"
    assert body["has_password"] is True
    assert body["has_saved_session"] is False
    assert body["last_used_at"] is None
    assert body["created_at"].endswith("Z")
    assert set(body) == {
        "id",
        "name",
        "site_url",
        "username",
        "has_password",
        "has_saved_session",
        "last_used_at",
        "created_at",
    }
    assert PORTAL_PASSWORD not in response.text


async def test_password_is_stored_encrypted(
    client: httpx.AsyncClient, session: AsyncSession, settings: Settings
) -> None:
    created = await _create(client)

    row = await _row(session, created["id"])

    assert row.password_encrypted != PORTAL_PASSWORD
    assert PORTAL_PASSWORD not in row.password_encrypted
    assert crypto.decrypt(row.password_encrypted, settings) == PORTAL_PASSWORD


async def test_list_is_paginated_and_never_contains_passwords(client: httpx.AsyncClient) -> None:
    for index in range(3):
        await _create(client, name=f"portal {index}")

    response = await client.get(URL, params={"page": 1, "page_size": 2})

    assert response.status_code == 200
    body = response.json()
    assert (body["page"], body["page_size"], body["total"]) == (1, 2, 3)
    assert len(body["items"]) == 2
    assert PORTAL_PASSWORD not in response.text
    assert "password" not in response.text.replace("has_password", "")


async def test_list_rejects_page_size_over_limit(client: httpx.AsyncClient) -> None:
    response = await client.get(URL, params={"page_size": 101})

    _assert_error(response, 422, "validation_error")


async def test_update_without_password_keeps_ciphertext_and_session(
    client: httpx.AsyncClient, session: AsyncSession
) -> None:
    created = await _create(client)
    row = await _row(session, created["id"])
    row.storage_state_path = SESSION_PATH
    await session.flush()
    before = row.password_encrypted

    response = await client.patch(f"{URL}/{created['id']}", json={"name": "Renamed"})

    assert response.status_code == 200
    body = response.json()
    assert body["name"] == "Renamed"
    assert body["has_saved_session"] is True
    assert (await _row(session, created["id"])).password_encrypted == before
    assert PORTAL_PASSWORD not in response.text


async def test_update_with_password_reencrypts_and_clears_session(
    client: httpx.AsyncClient, session: AsyncSession, settings: Settings
) -> None:
    created = await _create(client)
    row = await _row(session, created["id"])
    row.storage_state_path = SESSION_PATH
    await session.flush()

    response = await client.patch(f"{URL}/{created['id']}", json={"password": OTHER_PASSWORD})

    assert response.status_code == 200
    assert response.json()["has_saved_session"] is False
    assert OTHER_PASSWORD not in response.text
    updated = await _row(session, created["id"])
    assert crypto.decrypt(updated.password_encrypted, settings) == OTHER_PASSWORD


async def test_update_site_url_clears_session_but_same_url_does_not(
    client: httpx.AsyncClient, session: AsyncSession
) -> None:
    created = await _create(client)
    row = await _row(session, created["id"])
    row.storage_state_path = SESSION_PATH
    await session.flush()

    same = await client.patch(f"{URL}/{created['id']}", json={"site_url": PAYLOAD["site_url"]})
    changed = await client.patch(f"{URL}/{created['id']}", json={"site_url": "https://other.test"})

    assert same.json()["has_saved_session"] is True
    assert changed.json()["has_saved_session"] is False
    assert changed.json()["site_url"] == "https://other.test"


async def test_update_clear_session_flag_clears_session(
    client: httpx.AsyncClient, session: AsyncSession
) -> None:
    created = await _create(client)
    row = await _row(session, created["id"])
    row.storage_state_path = SESSION_PATH
    await session.flush()

    response = await client.patch(f"{URL}/{created['id']}", json={"clear_session": True})

    assert response.status_code == 200
    assert response.json()["has_saved_session"] is False


def _write_session(settings: Settings, credential_id: str) -> Path:
    path = session_path(settings.artifacts_dir, uuid.UUID(credential_id))
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text('{"cookies": [], "origins": []}')
    return path


@pytest.mark.parametrize(
    "change",
    [
        {"clear_session": True},
        {"password": OTHER_PASSWORD},
        {"site_url": "https://other.test"},
    ],
)
async def test_changes_that_clear_the_session_also_delete_the_file(
    client: httpx.AsyncClient,
    session: AsyncSession,
    settings: Settings,
    change: dict[str, Any],
) -> None:
    created = await _create(client)
    other = await _create(client, name="Other")
    row = await _row(session, created["id"])
    row.storage_state_path = SESSION_PATH
    await session.flush()
    state_file = _write_session(settings, created["id"])
    other_file = _write_session(settings, other["id"])

    response = await client.patch(f"{URL}/{created['id']}", json=change)

    assert response.status_code == 200
    assert not state_file.exists()
    assert other_file.exists()


async def test_a_plain_update_keeps_the_session_file(
    client: httpx.AsyncClient, settings: Settings
) -> None:
    created = await _create(client)
    state_file = _write_session(settings, created["id"])

    await client.patch(f"{URL}/{created['id']}", json={"name": "Renamed"})

    assert state_file.exists()


async def test_clearing_a_session_with_no_file_is_fine(client: httpx.AsyncClient) -> None:
    created = await _create(client)

    response = await client.patch(f"{URL}/{created['id']}", json={"clear_session": True})

    assert response.status_code == 200


async def test_a_session_file_that_cannot_be_deleted_fails_loudly(
    client: httpx.AsyncClient, settings: Settings
) -> None:
    created = await _create(client)
    state_file = _write_session(settings, created["id"])
    state_file.unlink()
    state_file.mkdir()

    with pytest.raises(OSError):
        await client.patch(f"{URL}/{created['id']}", json={"clear_session": True})


async def test_delete_removes_credential(client: httpx.AsyncClient) -> None:
    created = await _create(client)

    deleted = await client.delete(f"{URL}/{created['id']}")
    again = await client.delete(f"{URL}/{created['id']}")

    assert deleted.status_code == 204
    _assert_error(again, 404, "not_found")


async def test_delete_in_use_conflicts_unless_forced(
    client: httpx.AsyncClient, session: AsyncSession
) -> None:
    created = await _create(client)
    session.add(
        Workflow(
            name="uses it",
            start_url="http://mock-portal/login",
            credential_id=uuid.UUID(created["id"]),
        )
    )
    await session.flush()

    blocked = await client.delete(f"{URL}/{created['id']}")
    forced = await client.delete(f"{URL}/{created['id']}", params={"force": "true"})

    _assert_error(blocked, 409, "conflict")
    assert forced.status_code == 204


async def test_unknown_id_gives_not_found_error_shape(client: httpx.AsyncClient) -> None:
    missing = f"{URL}/{uuid.uuid4()}"

    patch = await client.patch(missing, json={"name": "x"})
    delete = await client.delete(missing)

    for response in (patch, delete):
        error = _assert_error(response, 404, "not_found")
        assert error["message"]


@pytest.mark.parametrize(
    ("overrides", "field"),
    [
        ({"site_url": "not a url"}, "site_url"),
        ({"site_url": "ftp://mock-portal"}, "site_url"),
        ({"site_url": "http://"}, "site_url"),
        ({"name": ""}, "name"),
        ({"username": ""}, "username"),
        ({"password": ""}, "password"),
    ],
)
async def test_create_validation_errors_use_the_error_shape(
    client: httpx.AsyncClient, overrides: dict[str, str], field: str
) -> None:
    response = await client.post(URL, json={**PAYLOAD, **overrides})

    error = _assert_error(response, 422, "validation_error")
    assert error["details"]["field"] == field


async def test_create_missing_password_is_validation_error(client: httpx.AsyncClient) -> None:
    payload = {key: value for key, value in PAYLOAD.items() if key != "password"}

    response = await client.post(URL, json=payload)

    error = _assert_error(response, 422, "validation_error")
    assert error["details"]["field"] == "password"


async def test_update_rejects_null_and_bad_url(client: httpx.AsyncClient) -> None:
    created = await _create(client)
    target = f"{URL}/{created['id']}"

    null_name = await client.patch(target, json={"name": None})
    bad_url = await client.patch(target, json={"site_url": "mock-portal"})

    _assert_error(null_name, 422, "validation_error")
    _assert_error(bad_url, 422, "validation_error")


async def test_validation_error_does_not_echo_the_password(client: httpx.AsyncClient) -> None:
    response = await client.post(URL, json={**PAYLOAD, "site_url": "nope"})

    assert response.status_code == 422
    assert PORTAL_PASSWORD not in response.text


async def test_routes_require_a_session(anonymous: httpx.AsyncClient) -> None:
    some_id = uuid.uuid4()
    responses = [
        await anonymous.get(URL),
        await anonymous.post(URL, json=PAYLOAD),
        await anonymous.patch(f"{URL}/{some_id}", json={"name": "x"}),
        await anonymous.delete(f"{URL}/{some_id}"),
    ]

    for response in responses:
        _assert_error(response, 401, "unauthorized")


async def test_password_never_appears_in_logs(
    client: httpx.AsyncClient, caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level(logging.DEBUG):
        created = await _create(client)
        await client.patch(f"{URL}/{created['id']}", json={"password": OTHER_PASSWORD})
        await client.post(URL, json={**PAYLOAD, "site_url": "bad"})
        await client.delete(f"{URL}/{created['id']}")

    assert PORTAL_PASSWORD not in caplog.text
    assert OTHER_PASSWORD not in caplog.text


@pytest.mark.parametrize("key", ["", "not-a-fernet-key"])
async def test_missing_or_invalid_key_fails_without_storing(
    client: httpx.AsyncClient, app: FastAPI, settings: Settings, key: str
) -> None:
    broken = settings.model_copy(update={"fernet_key": SecretStr(key)})
    app.dependency_overrides[get_app_settings] = lambda: broken

    response = await client.post(URL, json=PAYLOAD)

    error = _assert_error(response, 500, "internal_error")
    assert PORTAL_PASSWORD not in response.text
    assert "FERNET" not in error["message"]
    listing = await client.get(URL)
    assert listing.json()["total"] == 0


async def test_fernet_key_never_appears_in_responses_or_logs(
    client: httpx.AsyncClient, settings: Settings, caplog: pytest.LogCaptureFixture
) -> None:
    fernet_key = settings.fernet_key.get_secret_value()

    with caplog.at_level(logging.DEBUG):
        created = await _create(client)
        responses = [
            await client.get(URL),
            await client.get(f"{URL}/{created['id']}"),
            await client.patch(f"{URL}/{created['id']}", json={"password": OTHER_PASSWORD}),
            await client.post(URL, json={**PAYLOAD, "site_url": "bad"}),
        ]

    assert fernet_key not in caplog.text
    assert all(fernet_key not in response.text for response in responses)
