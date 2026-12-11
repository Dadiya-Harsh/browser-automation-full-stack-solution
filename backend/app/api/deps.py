from collections.abc import AsyncIterator
from typing import Annotated, cast

from fastapi import Depends, Request, status
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from app.config import Settings, get_settings
from app.core.errors import AppError, ErrorCode
from app.core.rate_limit import SlidingWindowLimiter
from app.models import User
from app.services import auth as auth_service


def get_engine(request: Request) -> AsyncEngine:
    return cast(AsyncEngine, request.app.state.engine)


def get_app_settings() -> Settings:
    return get_settings()


def get_login_limiter(request: Request) -> SlidingWindowLimiter:
    return cast(SlidingWindowLimiter, request.app.state.login_limiter)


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
