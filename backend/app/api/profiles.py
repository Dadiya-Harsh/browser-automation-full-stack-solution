import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, get_db
from app.core.pagination import Page, PageParamsDep
from app.models import User
from app.models.enums import ProfileType
from app.schemas.profiles import ProfileCreate, ProfileRead, ProfileUpdate
from app.services import profiles as profile_service

router = APIRouter(prefix="/profiles", tags=["profiles"])

SessionDep = Annotated[AsyncSession, Depends(get_db)]
CurrentUser = Annotated[User, Depends(get_current_user)]
MAX_SEARCH_LENGTH = 255


@router.get("", response_model=Page[ProfileRead], status_code=status.HTTP_200_OK)
async def list_profiles(
    _user: CurrentUser,
    session: SessionDep,
    params: PageParamsDep,
    type: ProfileType | None = None,  # noqa: A002 - query param name fixed by docs/API.md
    q: Annotated[str | None, Query(max_length=MAX_SEARCH_LENGTH)] = None,
) -> Page[ProfileRead]:
    return await profile_service.list_profiles(session, params, type, q)


@router.post("", response_model=ProfileRead, status_code=status.HTTP_201_CREATED)
async def create_profile(
    body: ProfileCreate, _user: CurrentUser, session: SessionDep
) -> ProfileRead:
    profile = await profile_service.create_profile(session, body)
    return ProfileRead.model_validate(profile)


@router.get("/{profile_id}", response_model=ProfileRead, status_code=status.HTTP_200_OK)
async def read_profile(
    profile_id: uuid.UUID, _user: CurrentUser, session: SessionDep
) -> ProfileRead:
    return ProfileRead.model_validate(await profile_service.get_profile(session, profile_id))


@router.patch("/{profile_id}", response_model=ProfileRead, status_code=status.HTTP_200_OK)
async def update_profile(
    profile_id: uuid.UUID, body: ProfileUpdate, _user: CurrentUser, session: SessionDep
) -> ProfileRead:
    profile = await profile_service.update_profile(session, profile_id, body)
    return ProfileRead.model_validate(profile)


@router.delete("/{profile_id}", response_model=None, status_code=status.HTTP_204_NO_CONTENT)
async def delete_profile(
    profile_id: uuid.UUID, _user: CurrentUser, session: SessionDep, force: bool = False
) -> None:
    await profile_service.delete_profile(session, profile_id, force)
