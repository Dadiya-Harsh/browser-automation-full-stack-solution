from typing import Annotated

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_app_settings, get_current_user, get_db
from app.config import Settings
from app.schemas.settings import SettingsRead, SettingsUpdate
from app.services import settings as settings_service

router = APIRouter(prefix="/settings", tags=["settings"], dependencies=[Depends(get_current_user)])

SessionDep = Annotated[AsyncSession, Depends(get_db)]
DefaultsDep = Annotated[Settings, Depends(get_app_settings)]


@router.get("", response_model=SettingsRead, status_code=status.HTTP_200_OK)
async def read_settings(session: SessionDep, defaults: DefaultsDep) -> SettingsRead:
    return await settings_service.get_settings_view(session, defaults)


@router.patch("", response_model=SettingsRead, status_code=status.HTTP_200_OK)
async def patch_settings(
    body: SettingsUpdate, session: SessionDep, defaults: DefaultsDep
) -> SettingsRead:
    return await settings_service.update_settings(session, defaults, body)
