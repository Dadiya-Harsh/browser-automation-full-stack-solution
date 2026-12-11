import uuid

import pytest
from sqlalchemy import func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import ApiToken, Credential, User
from app.models.enums import TokenSource, UserRole


def _user(email: str = "demo@autofill.local") -> User:
    return User(email=email, password_hash="hash")


async def _saved_user(session: AsyncSession) -> User:
    user = _user()
    session.add(user)
    await session.flush()
    return user


def _token(user: User, token_hash: str = "a" * 64) -> ApiToken:
    return ApiToken(user_id=user.id, name="Chrome", prefix="af_7Kq2", token_hash=token_hash)


async def test_user_gets_uuid_timestamps_and_default_role(session: AsyncSession) -> None:
    user = _user()
    session.add(user)
    await session.flush()
    await session.refresh(user)

    assert isinstance(user.id, uuid.UUID)
    assert user.role is UserRole.USER
    assert user.created_at.tzinfo is not None
    assert user.updated_at.tzinfo is not None


async def test_user_email_must_be_unique(session: AsyncSession) -> None:
    session.add_all([_user(), _user()])

    with pytest.raises(IntegrityError, match="uq_users_email"):
        await session.flush()


async def test_database_rejects_an_unknown_role(session: AsyncSession) -> None:
    statement = text("INSERT INTO users (email, password_hash, role) VALUES ('a@b.c', 'h', 'root')")

    with pytest.raises(IntegrityError, match="ck_users_role"):
        await session.execute(statement)


async def test_token_defaults_and_hash_is_unique(session: AsyncSession) -> None:
    user = await _saved_user(session)
    first, second = _token(user), _token(user)
    session.add_all([first, second])

    with pytest.raises(IntegrityError, match="uq_api_tokens_token_hash"):
        await session.flush()


async def test_token_defaults(session: AsyncSession) -> None:
    token = _token(await _saved_user(session))
    session.add(token)
    await session.flush()
    await session.refresh(token)

    assert token.scopes == []
    assert token.created_via is TokenSource.MANUAL
    assert token.last_used_at is None


async def test_deleting_a_user_deletes_their_tokens(session: AsyncSession) -> None:
    session.add(_token(await _saved_user(session)))
    await session.flush()

    await session.execute(text("DELETE FROM users"))

    remaining = await session.scalar(select(func.count()).select_from(ApiToken))
    assert remaining == 0


async def test_credential_round_trip(session: AsyncSession) -> None:
    credential = Credential(
        name="Mock portal admin",
        site_url="http://mock-portal",
        username="admin",
        password_encrypted="gAAAA-ciphertext",
    )
    session.add(credential)
    await session.flush()
    await session.refresh(credential)

    assert credential.storage_state_path is None
    assert credential.last_used_at is None
