"""Approve and exchange for the "Connect extension" flow (docs/API.md endpoints 53 and 54)."""

import logging
from urllib.parse import urlsplit

from fastapi import status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError, ErrorCode
from app.core.rate_limit import SlidingWindowLimiter
from app.models import User
from app.models.enums import TokenSource
from app.schemas.extension import (
    ConnectApproved,
    ConnectExchanged,
    ExtensionUser,
    TokenCreate,
)
from app.services import tokens as tokens_service
from app.services.connect_codes import ConnectCodeStore

logger = logging.getLogger(__name__)

DONE_PATH = "/connect-extension/done"
INVALID_CODE_MESSAGE = "Invalid or expired code"
RATE_LIMITED_MESSAGE = "Too many attempts, try again later"
BAD_ORIGIN_MESSAGE = "Request must come from the dashboard"


def approve(store: ConnectCodeStore, user: User, device_name: str) -> ConnectApproved:
    issued = store.issue(user.id, device_name)
    logger.info("extension connect code issued user_id=%s", user.id)
    return ConnectApproved(
        code=issued.code,
        expires_at=issued.expires_at,
        redirect_url=f"{DONE_PATH}?code={issued.code}",
    )


def check_exchange_allowed(limiter: SlidingWindowLimiter, key: str) -> None:
    retry_after = limiter.retry_after(key)
    if retry_after is not None:
        logger.warning("extension connect rate limit hit")
        raise AppError(
            ErrorCode.RATE_LIMITED,
            RATE_LIMITED_MESSAGE,
            status.HTTP_429_TOO_MANY_REQUESTS,
            {"retry_after_seconds": retry_after},
        )


def _invalid_code() -> AppError:
    return AppError(ErrorCode.INVALID_CODE, INVALID_CODE_MESSAGE, status.HTTP_400_BAD_REQUEST)


async def exchange(
    session: AsyncSession,
    store: ConnectCodeStore,
    limiter: SlidingWindowLimiter,
    limiter_key: str,
    code: str,
) -> ConnectExchanged:
    check_exchange_allowed(limiter, limiter_key)
    pending = store.consume(code)
    user = await session.get(User, pending.user_id) if pending else None
    if pending is None or user is None:
        limiter.record(limiter_key)
        raise _invalid_code()
    created = await tokens_service.create_token(
        session, user, TokenCreate(name=pending.device_name), TokenSource.CONNECT
    )
    logger.info("extension connected user_id=%s token_id=%s", user.id, created.id)
    return ConnectExchanged(
        token=created.token,
        token_id=created.id,
        user=ExtensionUser(id=user.id, email=user.email),
    )


def _origin_of(value: str) -> str | None:
    parts = urlsplit(value)
    if not parts.scheme or not parts.netloc:
        return None
    return f"{parts.scheme}://{parts.netloc}".lower()


def _matches_dashboard(value: str, dashboard_origin: str, request_host: str) -> bool:
    origin = _origin_of(value)
    if origin is None:
        return False
    if dashboard_origin:
        return origin == dashboard_origin.rstrip("/").lower()
    # nginx forwards the host without its port, so only the hostname can be compared.
    return urlsplit(origin).hostname == request_host.partition(":")[0].lower()


def check_dashboard_origin(
    origin: str | None, referer: str | None, dashboard_origin: str, request_host: str
) -> None:
    """Reject a request whose Origin or Referer is present and is not the dashboard.

    Defense in depth: the session cookie is SameSite=lax, so a cross-site POST has no cookie.
    """
    for value in (origin, referer):
        if value is not None and not _matches_dashboard(value, dashboard_origin, request_host):
            logger.warning("extension connect approve rejected: foreign origin")
            raise AppError(ErrorCode.FORBIDDEN, BAD_ORIGIN_MESSAGE, status.HTTP_403_FORBIDDEN)
