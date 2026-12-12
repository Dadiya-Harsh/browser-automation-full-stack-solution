import uuid
from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, get_db
from app.core.pagination import Page, PageParamsDep
from app.models import User
from app.models.enums import MappingSourceType
from app.schemas.mappings import MappingLogDetail, MappingLogSummary
from app.services import mappings as mapping_service

router = APIRouter(prefix="/mappings", tags=["mappings"])

SessionDep = Annotated[AsyncSession, Depends(get_db)]
CurrentUser = Annotated[User, Depends(get_current_user)]
MAX_SEARCH_LENGTH = 255


@router.get("", response_model=Page[MappingLogSummary], status_code=status.HTTP_200_OK)
async def list_mappings(
    user: CurrentUser,
    session: SessionDep,
    params: PageParamsDep,
    source_type: MappingSourceType | None = None,
    source_id: uuid.UUID | None = None,
    date_from: Annotated[date | None, Query(alias="from")] = None,
    date_to: Annotated[date | None, Query(alias="to")] = None,
    q: Annotated[str | None, Query(max_length=MAX_SEARCH_LENGTH)] = None,
) -> Page[MappingLogSummary]:
    return await mapping_service.list_mappings(
        session,
        user.id,
        params,
        source_type=source_type,
        source_id=source_id,
        date_from=date_from,
        date_to=date_to,
        q=q,
    )


@router.get("/{mapping_id}", response_model=MappingLogDetail, status_code=status.HTTP_200_OK)
async def read_mapping(
    mapping_id: uuid.UUID, user: CurrentUser, session: SessionDep
) -> MappingLogDetail:
    return await mapping_service.get_mapping(session, user.id, mapping_id)
