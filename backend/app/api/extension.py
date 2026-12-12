from typing import Annotated

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import (
    ExtensionAuth,
    get_app_settings,
    get_current_user,
    get_db,
    get_extension_token,
)
from app.config import Settings
from app.models import User
from app.schemas.extension import ExtensionMe, ExtensionStatus, ExtensionTokenInfo, ExtensionUser
from app.services import extension_package
from app.services import tokens as tokens_service

router = APIRouter(prefix="/extension", tags=["extension"])

ZIP_MEDIA_TYPE = "application/zip"


@router.get("/package", response_class=Response, status_code=status.HTTP_200_OK)
async def download_package(
    _user: Annotated[User, Depends(get_current_user)],
    settings: Annotated[Settings, Depends(get_app_settings)],
) -> Response:
    content = await extension_package.build_package(settings.extension_dist_dir)
    return Response(
        content=content,
        media_type=ZIP_MEDIA_TYPE,
        headers={
            "Content-Disposition": f'attachment; filename="{extension_package.PACKAGE_FILENAME}"'
        },
    )


@router.get("/status", response_model=ExtensionStatus, status_code=status.HTTP_200_OK)
async def read_status(
    user: Annotated[User, Depends(get_current_user)],
    session: Annotated[AsyncSession, Depends(get_db)],
) -> ExtensionStatus:
    return await tokens_service.get_status(session, user)


@router.get("/me", response_model=ExtensionMe, status_code=status.HTTP_200_OK)
async def read_me(auth: Annotated[ExtensionAuth, Depends(get_extension_token)]) -> ExtensionMe:
    return ExtensionMe(
        user=ExtensionUser(id=auth.user.id, email=auth.user.email),
        token=ExtensionTokenInfo(
            id=auth.token.id, name=auth.token.name, scopes=list(auth.token.scopes)
        ),
    )
