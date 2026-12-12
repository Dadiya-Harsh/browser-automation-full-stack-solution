"""Extension tokens: creation, lookup by hash, revoke and the connection status.

Only the SHA-256 hash is stored. Tokens are 256 bits of randomness, so a fast hash is enough
(there is nothing to brute-force) and lets the lookup use the unique index on the hash.
"""

import hashlib
import hmac
import logging
import secrets
import uuid
from datetime import UTC, datetime, timedelta

from fastapi import status
from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError, ErrorCode
from app.models import ApiToken, User
from app.models.enums import TokenSource
from app.schemas.extension import ExtensionStatus, TokenCreate, TokenCreated, TokenList, TokenRead

logger = logging.getLogger(__name__)

TOKEN_PREFIX = "af_"
TOKEN_SECRET_BYTES = 32
# "af_" plus four characters of the secret: enough to tell tokens apart, useless to guess from.
DISPLAY_PREFIX_LENGTH = 7
CONNECTED_WINDOW = timedelta(minutes=10)
# Skip the stamp when the stored one is this fresh, so a busy extension isn't a write per call.
LAST_USED_STAMP_INTERVAL = timedelta(seconds=60)

SCOPE_PROFILES_READ = "profiles:read"
SCOPE_MAPPINGS_WRITE = "mappings:write"
SCOPE_DOCUMENTS_READ = "documents:read"
DEFAULT_SCOPES = (SCOPE_PROFILES_READ, SCOPE_MAPPINGS_WRITE, SCOPE_DOCUMENTS_READ)

NOT_FOUND_MESSAGE = "Token not found"
INVALID_TOKEN_MESSAGE = "Invalid or revoked token"
MISSING_SCOPE_MESSAGE = "Token does not allow this action"


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def generate_token() -> str:
    return TOKEN_PREFIX + secrets.token_urlsafe(TOKEN_SECRET_BYTES)


async def create_token(
    session: AsyncSession,
    user: User,
    body: TokenCreate,
    source: TokenSource = TokenSource.MANUAL,
) -> TokenCreated:
    token = generate_token()
    row = ApiToken(
        user_id=user.id,
        name=body.name,
        prefix=token[:DISPLAY_PREFIX_LENGTH],
        token_hash=hash_token(token),
        scopes=list(DEFAULT_SCOPES),
        created_via=source,
    )
    session.add(row)
    await session.commit()
    await session.refresh(row)
    logger.info("extension token created id=%s", row.id)
    return TokenCreated(
        id=row.id,
        name=row.name,
        token=token,
        prefix=row.prefix,
        scopes=row.scopes,
        created_at=row.created_at,
    )


async def list_tokens(session: AsyncSession, user: User) -> TokenList:
    rows = await session.scalars(
        select(ApiToken)
        .where(ApiToken.user_id == user.id)
        .order_by(ApiToken.created_at.desc(), ApiToken.id)
    )
    return TokenList(items=[TokenRead.model_validate(row) for row in rows])


async def revoke_token(session: AsyncSession, user: User, token_id: uuid.UUID) -> None:
    """Deleting the row is the revoke: the table has no `revoked_at`, and a gone hash is a 401."""
    result = await session.execute(
        delete(ApiToken).where(ApiToken.id == token_id, ApiToken.user_id == user.id)
    )
    if result.rowcount == 0:  # type: ignore[attr-defined]
        raise AppError(ErrorCode.NOT_FOUND, NOT_FOUND_MESSAGE, status.HTTP_404_NOT_FOUND)
    await session.commit()
    logger.info("extension token revoked id=%s", token_id)


async def authenticate_token(session: AsyncSession, token: str) -> tuple[ApiToken, User]:
    """Resolve a plain token to its row and owner, and stamp `last_used_at`."""
    token_hash = hash_token(token)
    row = await session.scalar(select(ApiToken).where(ApiToken.token_hash == token_hash))
    if row is None or not hmac.compare_digest(row.token_hash, token_hash):
        raise AppError(ErrorCode.UNAUTHORIZED, INVALID_TOKEN_MESSAGE, status.HTTP_401_UNAUTHORIZED)
    user = await session.get(User, row.user_id)
    if user is None:
        raise AppError(ErrorCode.UNAUTHORIZED, INVALID_TOKEN_MESSAGE, status.HTTP_401_UNAUTHORIZED)
    await _stamp_last_used(session, row.id)
    return row, user


async def _stamp_last_used(session: AsyncSession, token_id: uuid.UUID) -> None:
    """One UPDATE keyed by id: if a revoke deleted the row meanwhile, it matches nothing."""
    now = datetime.now(UTC)
    await session.execute(
        update(ApiToken)
        .where(
            ApiToken.id == token_id,
            or_(
                ApiToken.last_used_at.is_(None),
                ApiToken.last_used_at < now - LAST_USED_STAMP_INTERVAL,
            ),
        )
        .values(last_used_at=now)
        .execution_options(synchronize_session=False)
    )
    await session.commit()


def require_scope(token: ApiToken, scope: str) -> None:
    if scope not in token.scopes:
        raise AppError(ErrorCode.FORBIDDEN, MISSING_SCOPE_MESSAGE, status.HTTP_403_FORBIDDEN)


async def get_status(session: AsyncSession, user: User) -> ExtensionStatus:
    last_seen, count = (
        await session.execute(
            select(func.max(ApiToken.last_used_at), func.count(ApiToken.id)).where(
                ApiToken.user_id == user.id
            )
        )
    ).one()
    connected = last_seen is not None and datetime.now(UTC) - last_seen <= CONNECTED_WINDOW
    return ExtensionStatus(connected=connected, last_seen_at=last_seen, active_tokens=count)
