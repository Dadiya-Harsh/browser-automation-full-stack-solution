"""Password hashing, session tokens, login and the seeded dashboard user."""

import asyncio
import logging
import uuid
from datetime import UTC, datetime, timedelta

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from fastapi import status
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from app.config import Settings
from app.core.errors import AppError, ErrorCode
from app.core.rate_limit import SlidingWindowLimiter
from app.models import User
from app.models.enums import UserRole

logger = logging.getLogger(__name__)

SESSION_COOKIE_NAME = "af_session"
JWT_ALGORITHM = "HS256"
LOGIN_ATTEMPT_LIMIT = 5
LOGIN_WINDOW_SECONDS = 300

_hasher = PasswordHasher()
# Verified against when the email is unknown, so both failure paths cost the same time.
_DUMMY_HASH = _hasher.hash("timing-equalizer")

INVALID_LOGIN_MESSAGE = "Invalid email or password"


def create_login_limiter() -> SlidingWindowLimiter:
    return SlidingWindowLimiter(LOGIN_ATTEMPT_LIMIT, LOGIN_WINDOW_SECONDS)


def normalize_email(email: str) -> str:
    return email.strip().lower()


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password_hash: str, password: str) -> bool:
    try:
        return _hasher.verify(password_hash, password)
    except (VerificationError, InvalidHashError):
        # A wrong password or a corrupt stored hash both mean "not verified".
        return False


async def hash_password_async(password: str) -> str:
    return await asyncio.to_thread(hash_password, password)


async def verify_password_async(password_hash: str, password: str) -> bool:
    return await asyncio.to_thread(verify_password, password_hash, password)


def _signing_key(settings: Settings) -> str:
    secret = settings.jwt_secret.get_secret_value()
    if not secret:
        raise RuntimeError("JWT_SECRET is not set; the dashboard login cannot work without it")
    return secret


def create_access_token(user_id: uuid.UUID, settings: Settings, now: datetime | None = None) -> str:
    issued_at = now or datetime.now(UTC)
    claims = {
        "sub": str(user_id),
        "iat": issued_at,
        "exp": issued_at + timedelta(minutes=settings.jwt_expire_minutes),
    }
    return jwt.encode(claims, _signing_key(settings), algorithm=JWT_ALGORITHM)


def _unauthorized(message: str) -> AppError:
    return AppError(ErrorCode.UNAUTHORIZED, message, status.HTTP_401_UNAUTHORIZED)


def decode_access_token(token: str, settings: Settings) -> uuid.UUID:
    try:
        claims = jwt.decode(
            token,
            _signing_key(settings),
            algorithms=[JWT_ALGORITHM],
            options={"require": ["sub", "exp"]},
        )
        return uuid.UUID(claims["sub"])
    except (jwt.InvalidTokenError, ValueError) as exc:
        raise _unauthorized("Not signed in") from exc


async def get_user_by_email(session: AsyncSession, email: str) -> User | None:
    result = await session.scalars(select(User).where(User.email == normalize_email(email)))
    return result.first()


async def get_user_by_id(session: AsyncSession, user_id: uuid.UUID) -> User | None:
    result = await session.scalars(select(User).where(User.id == user_id))
    return result.first()


async def authenticate(session: AsyncSession, email: str, password: str) -> User:
    user = await get_user_by_email(session, email)
    stored_hash = user.password_hash if user else _DUMMY_HASH
    password_ok = await verify_password_async(stored_hash, password)
    if user is None or not password_ok:
        raise _unauthorized(INVALID_LOGIN_MESSAGE)
    return user


def check_login_allowed(limiter: SlidingWindowLimiter, key: str) -> None:
    retry_after = limiter.retry_after(key)
    if retry_after is not None:
        logger.warning("login rate limit hit")
        raise AppError(
            ErrorCode.RATE_LIMITED,
            "Too many login attempts, try again later",
            status.HTTP_429_TOO_MANY_REQUESTS,
            {"retry_after_seconds": retry_after},
        )


async def change_password(
    session: AsyncSession, user: User, current_password: str, new_password: str
) -> None:
    if not await verify_password_async(user.password_hash, current_password):
        raise _unauthorized("Current password is incorrect")
    user.password_hash = await hash_password_async(new_password)
    await session.commit()


async def seed_demo_user(engine: AsyncEngine, settings: Settings) -> bool:
    """Create the seed admin from settings if its email is absent. Returns True when added."""
    email = normalize_email(settings.seed_user_email)
    password = settings.seed_user_password.get_secret_value()
    if not email or not password:
        logger.error(
            "SEED_DEMO_USER is on but SEED_USER_EMAIL or SEED_USER_PASSWORD is empty: "
            "no dashboard user was created"
        )
        return False
    async with AsyncSession(engine, expire_on_commit=False) as session:
        if await get_user_by_email(session, email) is not None:
            return False
        password_hash = await hash_password_async(password)
        # ON CONFLICT keeps two backends starting at once from failing on the unique email.
        statement = (
            insert(User)
            .values(email=email, password_hash=password_hash, role=UserRole.ADMIN)
            .on_conflict_do_nothing(index_elements=["email"])
        )
        result = await session.execute(statement)
        await session.commit()
        return bool(result.rowcount)  # type: ignore[attr-defined]
