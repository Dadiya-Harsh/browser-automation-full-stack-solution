"""Endpoints for the stack itself, not for the dashboard or the extension.

`/internal/vnc-auth` is nginx's `auth_request` target for `/vnc/`. nginx exposes it only to its
own subrequests; the check is the signed ticket, not a user cookie.
"""

from typing import Annotated

from fastapi import APIRouter, Depends, Header, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_app_settings, get_db
from app.config import Settings
from app.core.errors import AppError, ErrorCode
from app.services import takeover as takeover_service
from app.services.live_ticket import InvalidTicket

router = APIRouter(prefix="/internal", tags=["internal"], include_in_schema=False)

UPSTREAM_HEADER = "X-Vnc-Upstream"


@router.get("/vnc-auth", response_model=None, status_code=status.HTTP_204_NO_CONTENT)
async def vnc_auth(
    session: Annotated[AsyncSession, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_app_settings)],
    ticket: Annotated[str, Header(alias="X-Vnc-Ticket")] = "",
) -> Response:
    try:
        upstream = await takeover_service.authorize_vnc(session, ticket, settings)
    except InvalidTicket as exc:
        raise AppError(
            ErrorCode.UNAUTHORIZED, "Invalid live-view ticket", status.HTTP_401_UNAUTHORIZED
        ) from exc
    return Response(status_code=status.HTTP_204_NO_CONTENT, headers={UPSTREAM_HEADER: upstream})
