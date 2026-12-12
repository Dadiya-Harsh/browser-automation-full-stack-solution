import uuid
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_app_settings, get_current_user, get_db
from app.config import Settings
from app.core.pagination import Page, PageParamsDep
from app.models import User
from app.models.enums import HealKind
from app.schemas.heals import HealDetail, HealRead
from app.services import heals as heal_service

router = APIRouter(tags=["heals"])

SessionDep = Annotated[AsyncSession, Depends(get_db)]
CurrentUser = Annotated[User, Depends(get_current_user)]
SettingsDep = Annotated[Settings, Depends(get_app_settings)]


@router.get("/heals", response_model=Page[HealRead], status_code=status.HTTP_200_OK)
async def list_heals(
    _user: CurrentUser,
    session: SessionDep,
    params: PageParamsDep,
    workflow_id: uuid.UUID | None = None,
    kind: HealKind | None = None,
    verified: bool | None = None,
    date_from: Annotated[date | None, Query(alias="from")] = None,
    date_to: Annotated[date | None, Query(alias="to")] = None,
) -> Page[HealRead]:
    return await heal_service.list_heals(
        session,
        params,
        workflow_id=workflow_id,
        kind=kind,
        verified=verified,
        date_from=date_from,
        date_to=date_to,
    )


@router.get("/heals/{heal_id}", response_model=HealDetail, status_code=status.HTTP_200_OK)
async def read_heal(
    heal_id: uuid.UUID, _user: CurrentUser, session: SessionDep, settings: SettingsDep
) -> HealDetail:
    return await heal_service.get_heal(session, settings.artifacts_dir, heal_id)


@router.post("/heals/{heal_id}/rollback", response_model=HealRead, status_code=status.HTTP_200_OK)
async def rollback_heal(heal_id: uuid.UUID, _user: CurrentUser, session: SessionDep) -> HealRead:
    return await heal_service.rollback_heal(session, heal_id)
