from collections.abc import AsyncIterator, Callable, Coroutine
from dataclasses import dataclass
from typing import Annotated, Any, cast

from fastapi import Depends, Request, status
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from app.config import Settings, get_settings
from app.core.errors import AppError, ErrorCode
from app.core.rate_limit import SlidingWindowLimiter
from app.models import ApiToken, User
from app.services import auth as auth_service
from app.services import tokens as tokens_service
from app.services.connect_codes import ConnectCodeStore


def get_engine(request: Request) -> AsyncEngine:
    return cast(AsyncEngine, request.app.state.engine)


def get_app_settings() -> Settings:
    return get_settings()


def get_login_limiter(request: Request) -> SlidingWindowLimiter:
    return cast(SlidingWindowLimiter, request.app.state.login_limiter)


def get_connect_codes(request: Request) -> ConnectCodeStore:
    return cast(ConnectCodeStore, request.app.state.connect_codes)


def get_connect_limiter(
    request: Request, settings: Annotated[Settings, Depends(get_app_settings)]
) -> SlidingWindowLimiter:
    """Built on first use because its limits come from settings, which create_app doesn't read."""
    limiter = getattr(request.app.state, "connect_limiter", None)
    if limiter is None:
        limiter = SlidingWindowLimiter(
            settings.connect_exchange_attempt_limit, settings.connect_exchange_window_seconds
        )
        request.app.state.connect_limiter = limiter
    return cast(SlidingWindowLimiter, limiter)


async def get_db(
    engine: Annotated[AsyncEngine, Depends(get_engine)],
) -> AsyncIterator[AsyncSession]:
    async with AsyncSession(engine, expire_on_commit=False) as session:
        yield session


async def get_current_user(
    request: Request,
    session: Annotated[AsyncSession, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_app_settings)],
) -> User:
    token = request.cookies.get(auth_service.SESSION_COOKIE_NAME)
    if token is None:
        raise AppError(ErrorCode.UNAUTHORIZED, "Not signed in", status.HTTP_401_UNAUTHORIZED)
    user = await auth_service.get_user_by_id(
        session, auth_service.decode_access_token(token, settings)
    )
    if user is None:
        raise AppError(ErrorCode.UNAUTHORIZED, "Not signed in", status.HTTP_401_UNAUTHORIZED)
    return user


BEARER_SCHEME = "bearer"


@dataclass(frozen=True)
class ExtensionAuth:
    token: ApiToken
    user: User


def _bearer_token(request: Request) -> str:
    scheme, _, value = request.headers.get("Authorization", "").partition(" ")
    value = value.strip()
    if scheme.lower() != BEARER_SCHEME or not value:
        raise AppError(
            ErrorCode.UNAUTHORIZED,
            tokens_service.INVALID_TOKEN_MESSAGE,
            status.HTTP_401_UNAUTHORIZED,
        )
    return value


async def get_extension_token(
    request: Request, session: Annotated[AsyncSession, Depends(get_db)]
) -> ExtensionAuth:
    """Bearer auth for `/extension/*` working routes. The session cookie is not accepted here."""
    token, user = await tokens_service.authenticate_token(session, _bearer_token(request))
    return ExtensionAuth(token=token, user=user)


def require_scope(scope: str) -> Callable[..., Coroutine[Any, Any, ExtensionAuth]]:
    """Dependency factory: a valid token that also holds `scope`, else 403."""

    async def dependency(
        auth: Annotated[ExtensionAuth, Depends(get_extension_token)],
    ) -> ExtensionAuth:
        tokens_service.require_scope(auth.token, scope)
        return auth

    return dependency
