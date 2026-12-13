import json
import uuid
from collections.abc import AsyncIterator
from datetime import timedelta
from pathlib import Path
from typing import Any

import httpx
import pytest
from cryptography.fernet import Fernet
from fastapi import FastAPI
from openai.types.chat import ChatCompletion
from pydantic import SecretStr
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_app_settings, get_db
from app.config import Settings, get_settings
from app.main import create_app
from app.models import ApiToken, Credential, Document, ExtensionMapping, Profile, User
from app.models.enums import DocStatus, MappingSourceType, ProfileType
from app.services import auth as auth_service
from app.services import llm, storage
from app.services import tokens as tokens_service
from app.services.llm import Provider

EMAIL = "ext@autofill.local"
PASSWORD = "ext-password-123"
SECRET = "test-secret-" + "x" * 32
FIXTURES = Path(__file__).parent / "fixtures" / "extension"


def _recorded(name: str) -> ChatCompletion:
    return ChatCompletion.model_validate(json.loads((FIXTURES / f"{name}.json").read_text()))


class FakeClient:
    def __init__(self, *outcomes: ChatCompletion | Exception) -> None:
        self._outcomes = list(outcomes)
        self.calls: list[dict[str, Any]] = []
        self.chat = self
        self.completions = self

    async def create(self, **kwargs: Any) -> ChatCompletion:
        self.calls.append(kwargs)
        outcome = self._outcomes.pop(0)
        if isinstance(outcome, Exception):
            raise outcome
        return outcome


def _bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _error_code(response: httpx.Response, status: int) -> str:
    assert response.status_code == status
    code: str = response.json()["error"]["code"]
    return code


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
async def anonymous(app: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as http_client:
        yield http_client


async def _make_token(
    session: AsyncSession,
    user: User,
    scopes: list[str] | None = None,
    name: str = "Chrome on work laptop",
) -> tuple[str, ApiToken]:
    plain = tokens_service.generate_token()
    row = ApiToken(
        user_id=user.id,
        name=name,
        prefix=plain[:7],
        token_hash=tokens_service.hash_token(plain),
        scopes=list(tokens_service.DEFAULT_SCOPES) if scopes is None else scopes,
    )
    session.add(row)
    await session.flush()
    return plain, row


async def _make_document(
    session: AsyncSession,
    settings: Settings,
    *,
    filename: str = "rahul_shah_resume.pdf",
    status: DocStatus = DocStatus.DONE,
    hint: ProfileType | None = ProfileType.CANDIDATE,
    extracted_data: dict[str, Any] | None = None,
    content: bytes = b"%PDF-1.4 sample resume",
) -> Document:
    doc_id = uuid.uuid4()
    rel = f"documents/{doc_id}.pdf"
    await storage.save_file(settings.artifacts_dir, rel, content)
    doc = Document(
        id=doc_id,
        filename=filename,
        mime_type="application/pdf",
        size_bytes=len(content),
        storage_path=rel,
        status=status,
        profile_type_hint=hint,
        extracted_data=extracted_data,
    )
    session.add(doc)
    await session.flush()
    await session.refresh(doc)
    return doc


async def _make_profile(
    session: AsyncSession,
    *,
    name: str = "Rahul Shah - candidate",
    ptype: ProfileType = ProfileType.CANDIDATE,
    data: dict[str, Any] | None = None,
    files: dict[str, str] | None = None,
    source_document_id: uuid.UUID | None = None,
) -> Profile:
    profile = Profile(
        name=name,
        type=ptype,
        data=data
        if data is not None
        else {"full_name": "Rahul Shah", "email": "rahul@example.com", "country": "India"},
        files=files or {},
        source_document_id=source_document_id,
    )
    session.add(profile)
    await session.flush()
    await session.refresh(profile)
    return profile


async def test_extension_profiles_lists_and_filters_with_scope_check(
    anonymous: httpx.AsyncClient, session: AsyncSession, user: User
) -> None:
    p1 = await _make_profile(session, name="Rahul Shah - candidate", ptype=ProfileType.CANDIDATE)
    await _make_profile(
        session, name="Acme Vendor", ptype=ProfileType.VENDOR, data={"company_name": "Acme"}
    )
    token, _ = await _make_token(session, user)
    no_scope_token, _ = await _make_token(session, user, scopes=["documents:read"])

    assert _error_code(await anonymous.get("/api/extension/profiles"), 401) == "unauthorized"
    assert (
        _error_code(
            await anonymous.get("/api/extension/profiles", headers=_bearer(no_scope_token)), 403
        )
        == "forbidden"
    )

    resp = await anonymous.get(
        "/api/extension/profiles",
        params={"q": "Rahul", "type": "candidate"},
        headers=_bearer(token),
    )
    assert resp.status_code == 200
    items = resp.json()["items"]
    assert len(items) == 1
    assert items[0]["id"] == str(p1.id)
    assert items[0]["name"] == "Rahul Shah - candidate"
    assert items[0]["type"] == "candidate"
    assert items[0]["field_count"] == 3
    assert "data" not in items[0]


async def test_extension_documents_returns_only_done_docs_and_filters(
    anonymous: httpx.AsyncClient, session: AsyncSession, settings: Settings, user: User
) -> None:
    done_doc = await _make_document(
        session,
        settings,
        filename="rahul_resume.pdf",
        status=DocStatus.DONE,
        hint=ProfileType.CANDIDATE,
        extracted_data={
            "full_name": {"value": "Rahul Shah", "confidence": "high"},
            "email": {"value": "rahul@example.com", "confidence": "high"},
            "phone": {"value": None, "confidence": "none"},
        },
    )
    await _make_document(
        session, settings, filename="pending_resume.pdf", status=DocStatus.PROCESSING
    )
    await _make_document(
        session,
        settings,
        filename="vendor_sheet.pdf",
        status=DocStatus.DONE,
        hint=ProfileType.VENDOR,
    )
    token, _ = await _make_token(session, user)
    no_scope, _ = await _make_token(session, user, scopes=["profiles:read"])

    assert (
        _error_code(await anonymous.get("/api/extension/documents", headers=_bearer(no_scope)), 403)
        == "forbidden"
    )

    resp = await anonymous.get(
        "/api/extension/documents",
        params={"q": "rahul", "type": "candidate"},
        headers=_bearer(token),
    )
    assert resp.status_code == 200
    items = resp.json()["items"]
    assert len(items) == 1
    assert items[0]["id"] == str(done_doc.id)
    assert items[0]["field_count"] == 2
    assert items[0]["profile_type_hint"] == "candidate"


async def test_map_validates_source_exclusivity_limits_and_truncates_strings(
    anonymous: httpx.AsyncClient, session: AsyncSession, settings: Settings, user: User
) -> None:
    profile = await _make_profile(session)
    processing_doc = await _make_document(session, settings, status=DocStatus.PROCESSING)
    token, _ = await _make_token(session, user)

    base_page = {"url": "http://mock-portal/candidates/new", "title": "A" * 250}

    # Both profile_id and document_id -> 422
    both = await anonymous.post(
        "/api/extension/map",
        json={
            "profile_id": str(profile.id),
            "document_id": str(processing_doc.id),
            "page": base_page,
            "fields": [],
        },
        headers=_bearer(token),
    )
    assert _error_code(both, 422) == "validation_error"

    # Neither -> 422
    neither = await anonymous.post(
        "/api/extension/map",
        json={"page": base_page, "fields": []},
        headers=_bearer(token),
    )
    assert _error_code(neither, 422) == "validation_error"

    # Over 150 fields -> 422
    too_many = await anonymous.post(
        "/api/extension/map",
        json={
            "profile_id": str(profile.id),
            "page": base_page,
            "fields": [{"field_id": f"af-{i}", "type": "text"} for i in range(151)],
        },
        headers=_bearer(token),
    )
    assert _error_code(too_many, 422) == "validation_error"

    # Missing profile -> 404
    missing = await anonymous.post(
        "/api/extension/map",
        json={"profile_id": str(uuid.uuid4()), "page": base_page, "fields": []},
        headers=_bearer(token),
    )
    assert _error_code(missing, 404) == "not_found"

    # Non-done document -> 409
    not_done = await anonymous.post(
        "/api/extension/map",
        json={"document_id": str(processing_doc.id), "page": base_page, "fields": []},
        headers=_bearer(token),
    )
    assert _error_code(not_done, 409) == "conflict"

    # Invalid URL -> 422
    bad_url = await anonymous.post(
        "/api/extension/map",
        json={
            "profile_id": str(profile.id),
            "page": {"url": "http://[bad"},
            "fields": [],
        },
        headers=_bearer(token),
    )
    assert _error_code(bad_url, 422) == "validation_error"

    # Truncates long field strings to 200 chars without 422
    long_resp = await anonymous.post(
        "/api/extension/map",
        json={
            "profile_id": str(profile.id),
            "page": base_page,
            "fields": [{"field_id": "af-1", "type": "text", "name": "email", "label": "E" * 250}],
        },
        headers=_bearer(token),
    )
    assert long_resp.status_code == 200
    saved = await session.get(ExtensionMapping, uuid.UUID(long_resp.json()["mapping_id"]))
    assert saved is not None
    assert len(saved.page_title or "") == 200
    assert len(saved.fields[0]["label"]) == 200


async def test_map_uses_rules_then_ai_and_hits_form_hash_cache_on_repeat_scan(
    anonymous: httpx.AsyncClient,
    session: AsyncSession,
    user: User,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    profile = await _make_profile(
        session,
        data={"full_name": "Rahul Shah", "country": "Bharat"},
    )
    # Credential exists in DB; must never be used or exposed in mapping.
    session.add(
        Credential(
            name="Portal",
            site_url="http://mock-portal",
            username="admin",
            password_encrypted="enc",
        )
    )
    await session.flush()
    token, _ = await _make_token(session, user)

    fake_llm = FakeClient(_recorded("map_response"))
    monkeypatch.setattr(
        llm,
        "build_providers",
        lambda _s: [Provider("groq", "test-model", fake_llm)],
    )

    payload = {
        "profile_id": str(profile.id),
        "page": {"url": "http://mock-portal/candidates/new?step=1", "title": "Add Candidate"},
        "fields": [
            {
                "field_id": "af-1",
                "tag": "input",
                "type": "text",
                "name": "fullName",
                "label": "Full name",
            },
            {
                "field_id": "af-pw",
                "tag": "input",
                "type": "password",
                "name": "password",
                "label": "Password",
            },
            {
                "field_id": "af-country",
                "tag": "select",
                "type": "select-one",
                "name": "country",
                "label": "Country",
                "options": [{"value": "", "text": "Select"}, {"value": "IN", "text": "India"}],
            },
            {
                "field_id": "af-bad-opt",
                "tag": "select",
                "type": "select-one",
                "name": "region",
                "label": "Region",
                "options": [{"value": "IN", "text": "India"}],
            },
        ],
    }

    first = await anonymous.post("/api/extension/map", json=payload, headers=_bearer(token))
    assert first.status_code == 200
    body1 = first.json()
    assert len(fake_llm.calls) == 1
    assert body1["ai"] == {"used": True, "provider": "groq", "model": "test-model", "cached": False}
    assert body1["partial"] is False
    assert body1["summary"] == {"total": 4, "matched": 2, "low_confidence": 0, "no_match": 2}
    fields_by_id = {f["field_id"]: f for f in body1["fields"]}
    assert fields_by_id["af-1"]["value"] == "Rahul Shah"
    assert fields_by_id["af-1"]["method"] == "rule"
    assert fields_by_id["af-pw"]["value"] is None
    assert fields_by_id["af-pw"]["confidence"] == "none"
    assert fields_by_id["af-country"]["value"] == "IN"
    assert fields_by_id["af-country"]["method"] == "ai"
    # Invalid option returned by AI ("ZZ") must be discarded.
    assert fields_by_id["af-bad-opt"]["value"] is None
    assert fields_by_id["af-bad-opt"]["confidence"] == "none"

    # Repeat scan of same form (even with new field_ids/query) hits cache with 0 AI calls.
    payload["page"]["url"] = "http://mock-portal/candidates/new?step=2"
    payload["fields"][0]["field_id"] = "af-new-1"
    second = await anonymous.post("/api/extension/map", json=payload, headers=_bearer(token))
    assert second.status_code == 200
    body2 = second.json()
    assert len(fake_llm.calls) == 1
    assert body2["ai"] == {"used": False, "provider": None, "model": None, "cached": True}
    assert body2["fields"][0]["field_id"] == "af-new-1"
    assert body2["fields"][0]["method"] == "cache"
    assert body2["fields"][2]["value"] == "IN"
    assert body2["fields"][2]["method"] == "cache"

    # Updating the profile invalidates the cache.
    profile.updated_at = profile.updated_at + timedelta(minutes=1)
    await session.flush()
    fake_llm._outcomes.append(_recorded("map_response"))
    third = await anonymous.post("/api/extension/map", json=payload, headers=_bearer(token))
    assert third.status_code == 200
    assert len(fake_llm.calls) == 2
    assert third.json()["ai"]["cached"] is False


async def test_map_ai_failure_returns_partial_when_rules_matched_else_502(
    anonymous: httpx.AsyncClient,
    session: AsyncSession,
    user: User,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    profile = await _make_profile(session, data={"full_name": "Rahul Shah"})
    token, _ = await _make_token(session, user)
    monkeypatch.setattr(llm, "build_providers", lambda _s: [])

    # 1 rule match + 1 unmatched -> AI fails -> 200 with partial=true
    partial_resp = await anonymous.post(
        "/api/extension/map",
        json={
            "profile_id": str(profile.id),
            "page": {"url": "http://mock-portal/form"},
            "fields": [
                {"field_id": "af-1", "type": "text", "name": "full_name"},
                {"field_id": "af-2", "type": "text", "name": "mystery_field"},
            ],
        },
        headers=_bearer(token),
    )
    assert partial_resp.status_code == 200
    assert partial_resp.json()["partial"] is True
    assert partial_resp.json()["fields"][0]["value"] == "Rahul Shah"
    assert partial_resp.json()["fields"][1]["confidence"] == "none"

    # 0 rule matches + 1 unmatched -> AI fails -> 502 ai_provider_error
    fail_resp = await anonymous.post(
        "/api/extension/map",
        json={
            "profile_id": str(profile.id),
            "page": {"url": "http://mock-portal/form2"},
            "fields": [{"field_id": "af-2", "type": "text", "name": "mystery_field"}],
        },
        headers=_bearer(token),
    )
    assert _error_code(fail_resp, 502) == "ai_provider_error"


async def test_map_with_document_source_checks_scope_and_offers_file(
    anonymous: httpx.AsyncClient,
    session: AsyncSession,
    settings: Settings,
    user: User,
) -> None:
    doc = await _make_document(
        session,
        settings,
        filename="anita_cv.pdf",
        status=DocStatus.DONE,
        extracted_data={"email": {"value": "anita@example.com", "confidence": "high"}},
    )
    no_doc_scope, _ = await _make_token(session, user, scopes=["profiles:read"])
    docs_only_token, _ = await _make_token(
        session, user, scopes=["documents:read", "mappings:write"]
    )
    read_only_token, _ = await _make_token(session, user, scopes=["documents:read"])
    full_token, _ = await _make_token(session, user)

    forbidden = await anonymous.post(
        "/api/extension/map",
        json={
            "document_id": str(doc.id),
            "page": {"url": "http://mock-portal/apply"},
            "fields": [{"field_id": "af-1", "type": "email", "name": "email"}],
        },
        headers=_bearer(no_doc_scope),
    )
    assert _error_code(forbidden, 403) == "forbidden"

    # A token without mappings:write cannot map: the call stores a mapping row.
    no_write = await anonymous.post(
        "/api/extension/map",
        json={
            "document_id": str(doc.id),
            "page": {"url": "http://mock-portal/apply"},
            "fields": [{"field_id": "af-1", "type": "email", "name": "email"}],
        },
        headers=_bearer(read_only_token),
    )
    assert _error_code(no_write, 403) == "forbidden"

    # documents:read + mappings:write works with document_id, and is rejected for profile_id
    doc_only_ok = await anonymous.post(
        "/api/extension/map",
        json={
            "document_id": str(doc.id),
            "page": {"url": "http://mock-portal/apply"},
            "fields": [{"field_id": "af-1", "type": "email", "name": "email"}],
        },
        headers=_bearer(docs_only_token),
    )
    assert doc_only_ok.status_code == 200
    assert (
        _error_code(
            await anonymous.post(
                "/api/extension/map",
                json={
                    "profile_id": str(uuid.uuid4()),
                    "page": {"url": "http://mock-portal/apply"},
                    "fields": [],
                },
                headers=_bearer(docs_only_token),
            ),
            403,
        )
        == "forbidden"
    )

    ok = await anonymous.post(
        "/api/extension/map",
        json={
            "document_id": str(doc.id),
            "page": {"url": "http://mock-portal/apply"},
            "fields": [
                {"field_id": "af-1", "type": "email", "name": "email"},
                {"field_id": "af-2", "type": "file", "name": "resume", "accept": ".pdf"},
            ],
        },
        headers=_bearer(full_token),
    )
    assert ok.status_code == 200
    data = ok.json()
    assert data["source"] == {"type": "document", "id": str(doc.id), "name": "anita_cv.pdf"}
    assert data["fields"][0]["value"] == "anita@example.com"
    assert data["fields"][1]["value"] == {"document_id": str(doc.id), "filename": "anita_cv.pdf"}


async def test_extension_document_file_download_authorization_and_headers(
    anonymous: httpx.AsyncClient,
    session: AsyncSession,
    settings: Settings,
    user: User,
) -> None:
    unlinked_doc = await _make_document(
        session, settings, filename="private.pdf", content=b"%PDF-1.4 secret"
    )
    profile_doc = await _make_document(
        session, settings, filename="rahul_resume.pdf", content=b"%PDF-1.4 profile-file"
    )
    mapped_doc = await _make_document(
        session, settings, filename="mapped_doc.pdf", content=b"%PDF-1.4 mapped-file"
    )
    other_user = User(email="other-ext@autofill.local", password_hash="x")
    session.add(other_user)
    await session.flush()
    other_mapped_doc = await _make_document(
        session, settings, filename="other_mapped.pdf", content=b"%PDF-1.4 other-mapped"
    )
    await _make_profile(session, files={"resume": str(profile_doc.id)})
    session.add_all(
        [
            ExtensionMapping(
                user_id=user.id,
                page_url="http://mock-portal/apply",
                source_type=MappingSourceType.DOCUMENT,
                source_id=mapped_doc.id,
                fields=[],
                results=[],
                confirmed=False,
            ),
            ExtensionMapping(
                user_id=other_user.id,
                page_url="http://mock-portal/apply",
                source_type=MappingSourceType.DOCUMENT,
                source_id=other_mapped_doc.id,
                fields=[],
                results=[],
                confirmed=False,
            ),
        ]
    )
    await session.flush()

    token, _ = await _make_token(session, user)
    no_doc_scope, _ = await _make_token(session, user, scopes=["profiles:read"])

    assert (
        _error_code(
            await anonymous.get(
                f"/api/extension/documents/{profile_doc.id}/file", headers=_bearer(no_doc_scope)
            ),
            403,
        )
        == "forbidden"
    )
    assert (
        _error_code(
            await anonymous.get(
                f"/api/extension/documents/{other_mapped_doc.id}/file", headers=_bearer(token)
            ),
            403,
        )
        == "forbidden"
    )

    assert (
        _error_code(
            await anonymous.get(
                f"/api/extension/documents/{uuid.uuid4()}/file", headers=_bearer(token)
            ),
            404,
        )
        == "not_found"
    )
    assert (
        _error_code(
            await anonymous.get(
                f"/api/extension/documents/{unlinked_doc.id}/file", headers=_bearer(token)
            ),
            403,
        )
        == "forbidden"
    )

    for doc, expected_bytes, expected_name in (
        (profile_doc, b"%PDF-1.4 profile-file", "rahul_resume.pdf"),
        (mapped_doc, b"%PDF-1.4 mapped-file", "mapped_doc.pdf"),
    ):
        resp = await anonymous.get(
            f"/api/extension/documents/{doc.id}/file", headers=_bearer(token)
        )
        assert resp.status_code == 200
        assert resp.content == expected_bytes
        assert resp.headers["content-type"] == "application/pdf"
        assert resp.headers["x-filename"] == expected_name
        assert resp.headers["x-content-type-options"] == "nosniff"


async def test_save_mapping_results_updates_row_strips_password_and_stamps_profile(
    anonymous: httpx.AsyncClient,
    session: AsyncSession,
    user: User,
) -> None:
    profile = await _make_profile(session, data={"full_name": "Rahul Shah"})
    assert profile.last_used_at is None
    token, _ = await _make_token(session, user)
    no_write_token, _ = await _make_token(session, user, scopes=["profiles:read"])

    mapped = await anonymous.post(
        "/api/extension/map",
        json={
            "profile_id": str(profile.id),
            "page": {"url": "http://mock-portal/candidates/new"},
            "fields": [
                {"field_id": "af-1", "type": "text", "name": "full_name"},
                {"field_id": "af-pw", "type": "password", "name": "password"},
                {"field_id": "af-2", "type": "text", "name": "unknown_1"},
                {"field_id": "af-3", "type": "text", "name": "unknown_2"},
            ],
        },
        headers=_bearer(token),
    )
    assert mapped.status_code == 200
    mapping_id = mapped.json()["mapping_id"]

    results_payload = {
        "mapping_id": mapping_id,
        "results": [
            {
                "field_id": "af-1",
                "final_value": "Rahul Shah",
                "edited": False,
                "result": "filled",
                "error": None,
            },
            {
                "field_id": "af-pw",
                "final_value": "should-be-stripped",
                "edited": False,
                "result": "skipped",
                "error": None,
            },
            {
                "field_id": "af-2",
                "final_value": "Custom",
                "edited": True,
                "result": "filled",
                "error": None,
            },
            {
                "field_id": "af-3",
                "final_value": "X",
                "edited": False,
                "result": "failed",
                "error": "Input disabled",
            },
        ],
    }

    assert (
        _error_code(
            await anonymous.post(
                "/api/extension/mappings", json=results_payload, headers=_bearer(no_write_token)
            ),
            403,
        )
        == "forbidden"
    )

    saved_resp = await anonymous.post(
        "/api/extension/mappings", json=results_payload, headers=_bearer(token)
    )
    assert saved_resp.status_code == 201
    assert saved_resp.json() == {
        "mapping_id": mapping_id,
        "summary": {"filled": 2, "failed": 1, "skipped": 1, "edited": 1},
    }

    row = await session.scalar(
        select(ExtensionMapping).where(ExtensionMapping.id == uuid.UUID(mapping_id))
    )
    assert row is not None
    assert row.confirmed is True
    pw_result = next(r for r in row.results if r["field_id"] == "af-pw")
    assert pw_result["final_value"] is None

    await session.refresh(profile)
    assert profile.last_used_at is not None

    # Unknown or foreign mapping_id -> 404
    other_user = User(email="foreign@autofill.local", password_hash="x")
    session.add(other_user)
    await session.flush()
    foreign_mapping = ExtensionMapping(
        user_id=other_user.id,
        page_url="http://mock-portal/candidates/new",
        source_type=MappingSourceType.PROFILE,
        source_id=profile.id,
        fields=[{"field_id": "af-1", "type": "text"}],
        results=[],
        confirmed=False,
    )
    session.add(foreign_mapping)
    await session.flush()

    for bad_id in (str(uuid.uuid4()), str(foreign_mapping.id)):
        not_found = await anonymous.post(
            "/api/extension/mappings",
            json={"mapping_id": bad_id, "results": []},
            headers=_bearer(token),
        )
        assert _error_code(not_found, 404) == "not_found"

    # Unknown or duplicate field_id -> 422
    unknown_field = await anonymous.post(
        "/api/extension/mappings",
        json={
            "mapping_id": mapping_id,
            "results": [{"field_id": "af-missing", "final_value": "x", "result": "filled"}],
        },
        headers=_bearer(token),
    )
    assert _error_code(unknown_field, 422) == "validation_error"

    dup_field = await anonymous.post(
        "/api/extension/mappings",
        json={
            "mapping_id": mapping_id,
            "results": [
                {"field_id": "af-1", "final_value": "a", "result": "filled"},
                {"field_id": "af-1", "final_value": "b", "result": "filled"},
            ],
        },
        headers=_bearer(token),
    )
    assert _error_code(dup_field, 422) == "validation_error"

    # Invalid final_value shape -> 422
    bad_final_val = await anonymous.post(
        "/api/extension/mappings",
        json={
            "mapping_id": mapping_id,
            "results": [{"field_id": "af-1", "final_value": {"evil": "obj"}, "result": "filled"}],
        },
        headers=_bearer(token),
    )
    assert _error_code(bad_final_val, 422) == "validation_error"


async def test_map_stores_the_page_url_without_query_fragment_or_userinfo(
    anonymous: httpx.AsyncClient,
    session: AsyncSession,
    user: User,
) -> None:
    profile = await _make_profile(session, data={"full_name": "Rahul Shah"})
    token, _ = await _make_token(session, user)

    response = await anonymous.post(
        "/api/extension/map",
        json={
            "profile_id": str(profile.id),
            "page": {"url": "https://me:pw@portal.test/apply/step1?session=abc123#frag"},
            "fields": [{"field_id": "af-1", "type": "text", "name": "full_name"}],
        },
        headers=_bearer(token),
    )

    assert response.status_code == 200
    row = await session.get(ExtensionMapping, uuid.UUID(response.json()["mapping_id"]))
    assert row is not None
    assert row.page_url == "https://portal.test/apply/step1"


async def test_password_like_text_fields_are_never_mapped_or_kept(
    anonymous: httpx.AsyncClient,
    session: AsyncSession,
    user: User,
) -> None:
    profile = await _make_profile(session, data={"full_name": "Rahul Shah", "password": "p"})
    token, _ = await _make_token(session, user)
    mapped = await anonymous.post(
        "/api/extension/map",
        json={
            "profile_id": str(profile.id),
            "page": {"url": "http://mock-portal/signup"},
            "fields": [
                {"field_id": "af-1", "type": "text", "name": "full_name"},
                {"field_id": "af-2", "type": "text", "name": "user_passwd"},
                {"field_id": "af-3", "type": "text", "label": "Confirm password"},
            ],
        },
        headers=_bearer(token),
    )
    assert mapped.status_code == 200
    by_id = {f["field_id"]: f for f in mapped.json()["fields"]}
    assert by_id["af-2"]["value"] is None and by_id["af-3"]["value"] is None

    saved = await anonymous.post(
        "/api/extension/mappings",
        json={
            "mapping_id": mapped.json()["mapping_id"],
            "results": [
                {"field_id": "af-2", "final_value": "hunter2", "edited": True, "result": "filled"},
                {"field_id": "af-3", "final_value": "hunter2", "edited": True, "result": "filled"},
            ],
        },
        headers=_bearer(token),
    )
    assert saved.status_code == 201
    row = await session.get(ExtensionMapping, uuid.UUID(mapped.json()["mapping_id"]))
    assert row is not None
    assert "hunter2" not in json.dumps(row.results)


async def test_map_refuses_an_oversized_body_before_parsing_it(
    anonymous: httpx.AsyncClient, session: AsyncSession, user: User
) -> None:
    token, _ = await _make_token(session, user)
    body = json.dumps(
        {
            "profile_id": str(uuid.uuid4()),
            "page": {"url": "http://mock-portal/apply", "title": "x" * (3 * 1024 * 1024)},
            "fields": [],
        }
    )

    declared = await anonymous.post(
        "/api/extension/map",
        content=body,
        headers={**_bearer(token), "content-type": "application/json"},
    )
    assert _error_code(declared, 413) == "file_too_large"

    async def chunks() -> AsyncIterator[bytes]:
        for start in range(0, len(body), 65536):
            yield body[start : start + 65536].encode()

    streamed = await anonymous.post(
        "/api/extension/map",
        content=chunks(),
        headers={**_bearer(token), "content-type": "application/json"},
    )
    assert _error_code(streamed, 413) == "file_too_large"
