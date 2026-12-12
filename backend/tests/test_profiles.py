import logging
import uuid
from collections.abc import AsyncIterator

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_app_settings, get_db
from app.config import get_settings
from app.main import create_app
from app.models import Document, Workflow
from app.services import auth as auth_service

PROFILES = "/api/profiles"
LOGIN = "/api/auth/login"
EMAIL = "profiles@autofill.local"
PASSWORD = "demo1234"


@pytest.fixture
async def app(session: AsyncSession) -> FastAPI:
    application = create_app()

    async def _db() -> AsyncIterator[AsyncSession]:
        yield session

    application.dependency_overrides[get_db] = _db
    application.dependency_overrides[get_app_settings] = lambda: get_settings()
    return application


@pytest.fixture
async def anon_client(app: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as http_client:
        yield http_client


@pytest.fixture
async def client(anon_client: httpx.AsyncClient, session: AsyncSession) -> httpx.AsyncClient:
    from app.models import User

    session.add(User(email=EMAIL, password_hash=auth_service.hash_password(PASSWORD)))
    await session.flush()
    response = await anon_client.post(LOGIN, json={"email": EMAIL, "password": PASSWORD})
    assert response.status_code == 200
    return anon_client


@pytest.fixture
async def document(session: AsyncSession) -> Document:
    doc = Document(
        filename="resume.pdf", mime_type="application/pdf", size_bytes=10, storage_path="x"
    )
    session.add(doc)
    await session.flush()
    return doc


def _body(**overrides: object) -> dict[str, object]:
    body: dict[str, object] = {
        "name": "Rahul Shah - candidate",
        "type": "candidate",
        "data": {"full_name": "Rahul Shah", "skills": ["Python"], "address": {"city": "Pune"}},
    }
    body.update(overrides)
    return body


async def test_create_returns_profile_object(client: httpx.AsyncClient, document: Document) -> None:
    response = await client.post(
        PROFILES,
        json=_body(files={"resume": str(document.id)}, source_document_id=str(document.id)),
    )

    assert response.status_code == 201
    body = response.json()
    assert body["name"] == "Rahul Shah - candidate"
    assert body["field_count"] == 3
    assert body["files"] == {"resume": str(document.id)}
    assert body["source_document_id"] == str(document.id)
    assert body["last_used_at"] is None
    assert body["created_at"].endswith("Z")


async def test_get_returns_created_profile(client: httpx.AsyncClient) -> None:
    created = (await client.post(PROFILES, json=_body())).json()

    response = await client.get(f"{PROFILES}/{created['id']}")

    assert response.status_code == 200
    assert response.json() == created


async def test_list_paginates_and_filters(client: httpx.AsyncClient) -> None:
    for index in range(3):
        await client.post(PROFILES, json=_body(name=f"Cand {index}"))
    await client.post(PROFILES, json=_body(name="Acme Vendor_1", type="vendor"))

    page = (await client.get(PROFILES, params={"page": 1, "page_size": 2})).json()
    assert (page["page"], page["page_size"], page["total"], len(page["items"])) == (1, 2, 4, 2)

    vendors = (await client.get(PROFILES, params={"type": "vendor"})).json()
    assert [item["name"] for item in vendors["items"]] == ["Acme Vendor_1"]

    search = (await client.get(PROFILES, params={"q": "cand"})).json()
    assert search["total"] == 3
    wildcard = (await client.get(PROFILES, params={"q": "%"})).json()
    assert wildcard["total"] == 0


async def test_patch_replaces_data_whole(client: httpx.AsyncClient) -> None:
    created = (await client.post(PROFILES, json=_body())).json()

    response = await client.patch(
        f"{PROFILES}/{created['id']}", json={"name": "Renamed", "data": {"email": "a@b.co"}}
    )

    assert response.status_code == 200
    body = response.json()
    assert body["name"] == "Renamed"
    assert body["data"] == {"email": "a@b.co"}
    assert body["type"] == "candidate"


async def test_patch_rejects_null_and_unknown_document(
    client: httpx.AsyncClient,
) -> None:
    created = (await client.post(PROFILES, json=_body())).json()
    url = f"{PROFILES}/{created['id']}"

    assert (await client.patch(url, json={"data": None})).status_code == 422
    missing = await client.patch(url, json={"files": {"resume": str(uuid.uuid4())}})
    assert missing.status_code == 422


async def test_delete_removes_profile(client: httpx.AsyncClient) -> None:
    created = (await client.post(PROFILES, json=_body())).json()

    response = await client.delete(f"{PROFILES}/{created['id']}")

    assert response.status_code == 204
    assert (await client.get(f"{PROFILES}/{created['id']}")).status_code == 404


async def test_delete_blocked_by_workflow_unless_forced(
    client: httpx.AsyncClient, session: AsyncSession
) -> None:
    created = (await client.post(PROFILES, json=_body())).json()
    session.add(Workflow(name="wf", start_url="http://x", profile_id=uuid.UUID(created["id"])))
    await session.flush()

    blocked = await client.delete(f"{PROFILES}/{created['id']}")
    assert blocked.status_code == 409
    assert blocked.json()["error"]["code"] == "conflict"

    forced = await client.delete(f"{PROFILES}/{created['id']}", params={"force": "true"})
    assert forced.status_code == 204


@pytest.mark.parametrize(
    "data",
    [
        [1, 2],
        {"a": {"b": {"c": 1}}},
        {"a": [{"x": 1}]},
        {"": "empty key"},
        {"a": "x" * 5001},
    ],
)
async def test_create_rejects_invalid_data(client: httpx.AsyncClient, data: object) -> None:
    response = await client.post(PROFILES, json=_body(data=data))

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_error"


async def test_create_rejects_unknown_file_and_source_document(
    client: httpx.AsyncClient,
) -> None:
    unknown = str(uuid.uuid4())

    files = await client.post(PROFILES, json=_body(files={"resume": unknown}))
    source = await client.post(PROFILES, json=_body(source_document_id=unknown))
    not_uuid = await client.post(PROFILES, json=_body(files={"resume": "nope"}))

    assert files.status_code == source.status_code == not_uuid.status_code == 422
    assert files.json()["error"]["details"] == {"field": "files"}


async def test_create_rejects_bad_type_and_blank_name(client: httpx.AsyncClient) -> None:
    assert (await client.post(PROFILES, json=_body(type="alien"))).status_code == 422
    assert (await client.post(PROFILES, json=_body(name=""))).status_code == 422


async def test_unknown_profile_returns_error_shape(client: httpx.AsyncClient) -> None:
    response = await client.get(f"{PROFILES}/{uuid.uuid4()}")

    assert response.status_code == 404
    assert response.json()["error"]["code"] == "not_found"
    assert response.json()["error"]["message"]


async def test_endpoints_require_login(anon_client: httpx.AsyncClient) -> None:
    for response in (
        await anon_client.get(PROFILES),
        await anon_client.post(PROFILES, json=_body()),
        await anon_client.delete(f"{PROFILES}/{uuid.uuid4()}"),
    ):
        assert response.status_code == 401
        assert response.json()["error"]["code"] == "unauthorized"


async def test_profile_data_never_appears_in_logs(
    client: httpx.AsyncClient, caplog: pytest.LogCaptureFixture
) -> None:
    secret_value = "Distinctive-Name-For-Log-Check"
    body = {"name": "Log check", "type": "candidate", "data": {"full_name": secret_value}}

    with caplog.at_level(logging.DEBUG):
        created = await client.post(PROFILES, json=body)
        profile_id = created.json()["id"]
        await client.patch(f"{PROFILES}/{profile_id}", json={"data": {"full_name": secret_value}})
        await client.delete(f"{PROFILES}/{profile_id}")

    assert created.status_code == 201
    assert secret_value not in caplog.text
