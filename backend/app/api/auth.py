from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_app_settings, get_current_user, get_db, get_login_limiter
from app.config import Settings
from app.core.errors import AppError
from app.core.rate_limit import SlidingWindowLimiter
from app.models import User
from app.schemas.auth import ChangePasswordRequest, LoginRequest, LoginResponse, UserRead
from app.services import auth as auth_service

router = APIRouter(prefix="/auth", tags=["auth"])

UNKNOWN_CLIENT = "unknown"


def _limiter_key(request: Request, email: str) -> str:
    host = request.client.host if request.client else UNKNOWN_CLIENT
    return f"{host}|{auth_service.normalize_email(email)}"


@router.post("/login", response_model=LoginResponse, status_code=status.HTTP_200_OK)
async def login(
    body: LoginRequest,
    request: Request,
    response: Response,
    session: Annotated[AsyncSession, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_app_settings)],
    limiter: Annotated[SlidingWindowLimiter, Depends(get_login_limiter)],
) -> LoginResponse:
    key = _limiter_key(request, body.email)
    auth_service.check_login_allowed(limiter, key)
    try:
        user = await auth_service.authenticate(session, body.email, body.password)
    except AppError:
        limiter.record(key)
        raise
    limiter.reset(key)
    token = auth_service.create_access_token(user.id, settings)
    response.set_cookie(
        auth_service.SESSION_COOKIE_NAME,
        token,
        max_age=settings.jwt_expire_minutes * 60,
        path="/",
        httponly=True,
        samesite="lax",
        secure=settings.cookie_secure,
    )
    return LoginResponse(user=UserRead.model_validate(user))


@router.post("/logout", response_model=None, status_code=status.HTTP_204_NO_CONTENT)
async def logout(
    response: Response,
    _user: Annotated[User, Depends(get_current_user)],
    settings: Annotated[Settings, Depends(get_app_settings)],
) -> None:
    response.delete_cookie(
        auth_service.SESSION_COOKIE_NAME,
        path="/",
        httponly=True,
        samesite="lax",
        secure=settings.cookie_secure,
    )


@router.get("/me", response_model=UserRead, status_code=status.HTTP_200_OK)
async def read_me(user: Annotated[User, Depends(get_current_user)]) -> UserRead:
    return UserRead.model_validate(user)


@router.post("/change-password", response_model=None, status_code=status.HTTP_204_NO_CONTENT)
async def change_password(
    body: ChangePasswordRequest,
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db)],
) -> None:
    await auth_service.change_password(session, user, body.current_password, body.new_password)
