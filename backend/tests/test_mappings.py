import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
import pytest
from cryptography.fernet import Fernet
from fastapi import FastAPI
from pydantic import SecretStr
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_app_settings, get_db
from app.config import Settings, get_settings
from app.main import create_app
from app.models import ApiToken, Document, ExtensionMapping, Profile, User
from app.models.enums import DocStatus, MappingSourceType, ProfileType
from app.services import auth as auth_service
from app.services import tokens as tokens_service

EMAIL = "logs@autofill.local"
PASSWORD = "logs-password-123"
SECRET = "test-secret-" + "y" * 32


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return get_settings().model_copy(
        update={
            "jwt_secret": SecretStr(SECRET),
            "fernet_key": SecretStr(Fernet.generate_key().decode()),
            "artifacts_dir": tmp_path / "artifacts",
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
        login = await http_client.post(
            "/api/auth/login", json={"email": user.email, "password": PASSWORD}
        )
        assert login.status_code == 200
        yield http_client


@pytest.fixture
async def anonymous(app: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as http_client:
        yield http_client


async def test_mappings_require_cookie_auth(
    anonymous: httpx.AsyncClient, session: AsyncSession, user: User
) -> None:
    token = ApiToken(
        user_id=user.id,
        name="Chrome",
        prefix="af_x",
        token_hash=tokens_service.hash_token("af_test_token"),
        scopes=["profiles:read"],
    )
    session.add(token)
    await session.flush()

    assert (await anonymous.get("/api/mappings")).status_code == 401
    assert (
        await anonymous.get("/api/mappings", headers={"Authorization": "Bearer af_test_token"})
    ).status_code == 401


async def test_list_and_read_mappings_filters_pagination_and_detail(
    client: httpx.AsyncClient, session: AsyncSession, user: User
) -> None:
    profile = Profile(
        name="Rahul Shah", type=ProfileType.CANDIDATE, data={"full_name": "Rahul Shah"}
    )
    doc = Document(
        filename="invoice.pdf",
        mime_type="application/pdf",
        size_bytes=10,
        storage_path="documents/inv.pdf",
        status=DocStatus.DONE,
    )
    token = ApiToken(
        user_id=user.id,
        name="Chrome on work laptop",
        prefix="af_x",
        token_hash=tokens_service.hash_token("af_tok"),
        scopes=["profiles:read"],
    )
    other_user = User(email="other@autofill.local", password_hash="x")
    session.add_all([profile, doc, token, other_user])
    await session.flush()

    now = datetime.now(UTC)
    m1 = ExtensionMapping(
        user_id=user.id,
        token_id=token.id,
        page_url="http://mock-portal/candidates/new?step=1",
        page_title="Add Candidate",
        source_type=MappingSourceType.PROFILE,
        source_id=profile.id,
        fields=[
            {
                "field_id": "af-1",
                "label": "Full name",
                "name": "fullName",
                "type": "text",
                "value": "Rahul Shah",
                "display_value": "Rahul Shah",
                "source_key": "full_name",
                "confidence": "high",
                "method": "rule",
                "note": None,
            },
            {
                "field_id": "af-pw",
                "label": "Password",
                "name": "password",
                "type": "password",
                "value": "never-leak",
                "confidence": "none",
                "method": "rule",
            },
        ],
        results=[
            {
                "field_id": "af-1",
                "final_value": "Rahul Shah",
                "edited": False,
                "result": "filled",
                "error": None,
            },
            {
                "field_id": "af-pw",
                "final_value": "never-leak",
                "edited": False,
                "result": "skipped",
                "error": None,
            },
        ],
        confirmed=True,
        created_at=now,
    )
    m2 = ExtensionMapping(
        user_id=user.id,
        token_id=None,
        page_url="http://mock-portal/invoices/new",
        page_title="Upload Invoice",
        source_type=MappingSourceType.DOCUMENT,
        source_id=doc.id,
        fields=[],
        results=[],
        confirmed=False,
        created_at=now - timedelta(days=3),
    )
    foreign = ExtensionMapping(
        user_id=other_user.id,
        page_url="http://secret.local",
        source_type=MappingSourceType.PROFILE,
        source_id=profile.id,
        fields=[],
        results=[],
        confirmed=False,
    )
    session.add_all([m1, m2, foreign])
    await session.flush()

    # Unfiltered list: only current user's 2 rows
    resp = await client.get("/api/mappings")
    assert resp.status_code == 200
    body = resp.json()
    assert body["total"] == 2
    assert body["items"][0]["id"] == str(m1.id)
    assert body["items"][0]["token_name"] == "Chrome on work laptop"
    assert body["items"][0]["source"] == {
        "type": "profile",
        "id": str(profile.id),
        "name": "Rahul Shah",
    }
    assert body["items"][0]["summary"] == {
        "total": 2,
        "filled": 1,
        "failed": 0,
        "skipped": 1,
        "edited": 0,
    }
    assert body["items"][1]["token_name"] is None
    assert body["items"][1]["confirmed"] is False

    # Filter by source_type, source_id, q, and date range
    filtered = await client.get(
        "/api/mappings",
        params={
            "source_type": "profile",
            "source_id": str(profile.id),
            "q": "candidates",
            "from": now.date().isoformat(),
            "to": now.date().isoformat(),
        },
    )
    assert filtered.status_code == 200
    assert filtered.json()["total"] == 1

    # Invalid date range -> 422
    bad_dates = await client.get(
        "/api/mappings",
        params={"from": now.date().isoformat(), "to": (now.date() - timedelta(days=1)).isoformat()},
    )
    assert bad_dates.status_code == 422

    # Detail view
    detail_resp = await client.get(f"/api/mappings/{m1.id}")
    assert detail_resp.status_code == 200
    detail = detail_resp.json()
    assert len(detail["fields"]) == 2
    assert detail["fields"][0]["proposed_value"] == "Rahul Shah"
    assert detail["fields"][0]["final_value"] == "Rahul Shah"
    assert detail["fields"][0]["result"] == "filled"
    # Password values stay null even if raw JSONB had something
    assert detail["fields"][1]["proposed_value"] is None
    assert detail["fields"][1]["final_value"] is None

    # Other user's mapping or unknown ID -> 404
    assert (await client.get(f"/api/mappings/{foreign.id}")).status_code == 404
    assert (await client.get(f"/api/mappings/{uuid.uuid4()}")).status_code == 404
