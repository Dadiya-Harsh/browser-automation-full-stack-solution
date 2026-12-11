import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Document, Profile
from app.models.enums import DocStatus, ProfileType


def _document() -> Document:
    return Document(
        filename="rahul_shah_resume.pdf",
        mime_type="application/pdf",
        size_bytes=184233,
        storage_path="/data/artifacts/documents/abc.pdf",
    )


async def test_document_defaults_to_uploaded_with_no_extraction(session: AsyncSession) -> None:
    document = _document()
    session.add(document)
    await session.flush()
    await session.refresh(document)

    assert document.status is DocStatus.UPLOADED
    assert document.extracted_data is None
    assert document.profile_type_hint is None


async def test_document_stores_extracted_json_and_type_hint(session: AsyncSession) -> None:
    document = _document()
    document.profile_type_hint = ProfileType.CANDIDATE
    document.extracted_data = {"email": {"value": "a@b.c", "confidence": "high"}}
    session.add(document)
    await session.flush()
    session.expunge_all()

    loaded = await session.scalar(select(Document))

    assert loaded is not None
    assert loaded.profile_type_hint is ProfileType.CANDIDATE
    assert loaded.extracted_data == {"email": {"value": "a@b.c", "confidence": "high"}}


async def test_database_rejects_an_unknown_document_status(session: AsyncSession) -> None:
    statement = text(
        "INSERT INTO documents (filename, mime_type, size_bytes, storage_path, status) "
        "VALUES ('f', 'm', 1, 'p', 'archived')"
    )

    with pytest.raises(IntegrityError, match="ck_documents_status"):
        await session.execute(statement)


async def test_profile_keeps_nested_json_and_defaults(session: AsyncSession) -> None:
    profile = Profile(
        name="Rahul Shah - candidate",
        type=ProfileType.CANDIDATE,
        data={"skills": ["Python"], "address": {"city": "Pune"}},
    )
    session.add(profile)
    await session.flush()
    session.expunge_all()

    loaded = await session.scalar(select(Profile))

    assert loaded is not None
    assert loaded.type is ProfileType.CANDIDATE
    assert loaded.data == {"skills": ["Python"], "address": {"city": "Pune"}}
    assert loaded.files == {}
    assert loaded.last_used_at is None


async def test_database_rejects_an_unknown_profile_type(session: AsyncSession) -> None:
    statement = text("INSERT INTO profiles (name, type) VALUES ('p', 'robot')")

    with pytest.raises(IntegrityError, match="ck_profiles_type"):
        await session.execute(statement)


async def test_deleting_the_source_document_keeps_the_profile(session: AsyncSession) -> None:
    document = _document()
    session.add(document)
    await session.flush()
    session.add(Profile(name="p", type=ProfileType.CUSTOM, source_document_id=document.id))
    await session.flush()

    await session.execute(text("DELETE FROM documents"))
    session.expunge_all()

    profile = await session.scalar(select(Profile))
    assert profile is not None
    assert profile.source_document_id is None
