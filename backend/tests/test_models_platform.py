import uuid

import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import ApiToken, ExtensionMapping, Setting, User, WorkerHeartbeat
from app.models.enums import MappingSourceType


async def _user(session: AsyncSession) -> User:
    user = User(email="demo@autofill.local", password_hash="hash")
    session.add(user)
    await session.flush()
    return user


def _mapping(user: User, token_id: uuid.UUID | None = None) -> ExtensionMapping:
    return ExtensionMapping(
        user_id=user.id,
        token_id=token_id,
        page_url="http://mock-portal/candidates/new",
        source_type=MappingSourceType.PROFILE,
        source_id=uuid.uuid4(),
    )


async def test_mapping_defaults_to_unconfirmed_with_empty_lists(session: AsyncSession) -> None:
    mapping = _mapping(await _user(session))
    session.add(mapping)
    await session.flush()
    await session.refresh(mapping)

    assert mapping.confirmed is False
    assert mapping.fields == []
    assert mapping.results == []
    assert mapping.source_type is MappingSourceType.PROFILE


async def test_database_rejects_an_unknown_mapping_source_type(session: AsyncSession) -> None:
    user = await _user(session)
    statement = text(
        "INSERT INTO extension_mappings (user_id, page_url, source_type, source_id) "
        "VALUES (:user_id, 'u', 'spreadsheet', :source_id)"
    )

    with pytest.raises(IntegrityError, match="ck_extension_mappings_source_type"):
        await session.execute(statement, {"user_id": user.id, "source_id": uuid.uuid4()})


async def test_deleting_a_token_keeps_the_mapping_history(session: AsyncSession) -> None:
    user = await _user(session)
    token = ApiToken(user_id=user.id, name="Chrome", prefix="af_x", token_hash="b" * 64)
    session.add(token)
    await session.flush()
    session.add(_mapping(user, token.id))
    await session.flush()

    await session.execute(text("DELETE FROM api_tokens"))
    session.expunge_all()

    mapping = await session.scalar(select(ExtensionMapping))
    assert mapping is not None
    assert mapping.token_id is None


async def test_deleting_a_user_deletes_their_mappings(session: AsyncSession) -> None:
    session.add(_mapping(await _user(session)))
    await session.flush()

    await session.execute(text("DELETE FROM users"))

    assert await session.scalar(select(ExtensionMapping.id)) is None


async def test_heartbeat_worker_id_is_unique(session: AsyncSession) -> None:
    session.add_all([WorkerHeartbeat(worker_id="worker-1"), WorkerHeartbeat(worker_id="worker-1")])

    with pytest.raises(IntegrityError, match="uq_worker_heartbeats_worker_id"):
        await session.flush()


async def test_heartbeat_stamps_last_seen_at(session: AsyncSession) -> None:
    beat = WorkerHeartbeat(worker_id="worker-1")
    session.add(beat)
    await session.flush()
    await session.refresh(beat)

    assert beat.last_seen_at.tzinfo is not None


async def test_setting_keeps_any_json_value_and_key_is_unique(session: AsyncSession) -> None:
    session.add(Setting(key="limits", value={"max_ai_attempts_per_step": 2}))
    await session.flush()
    session.expunge_all()

    loaded = await session.scalar(select(Setting).where(Setting.key == "limits"))
    assert loaded is not None
    assert loaded.value == {"max_ai_attempts_per_step": 2}

    session.add(Setting(key="limits", value={}))
    with pytest.raises(IntegrityError, match="uq_settings_key"):
        await session.flush()
