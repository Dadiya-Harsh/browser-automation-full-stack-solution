import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_app_settings, get_current_user, get_db
from app.config import Settings
from app.core.pagination import Page, PageParamsDep
from app.schemas.credentials import CredentialCreate, CredentialRead, CredentialUpdate
from app.services import credentials as credentials_service

router = APIRouter(
    prefix="/credentials", tags=["credentials"], dependencies=[Depends(get_current_user)]
)

SessionDep = Annotated[AsyncSession, Depends(get_db)]
SettingsDep = Annotated[Settings, Depends(get_app_settings)]


@router.get("", response_model=Page[CredentialRead], status_code=status.HTTP_200_OK)
async def list_credentials(session: SessionDep, params: PageParamsDep) -> Page[CredentialRead]:
    return await credentials_service.list_credentials(session, params)


@router.post("", response_model=CredentialRead, status_code=status.HTTP_201_CREATED)
async def create_credential(
    body: CredentialCreate, session: SessionDep, settings: SettingsDep
) -> CredentialRead:
    return await credentials_service.create_credential(session, body, settings)


@router.patch("/{credential_id}", response_model=CredentialRead, status_code=status.HTTP_200_OK)
async def update_credential(
    credential_id: uuid.UUID, body: CredentialUpdate, session: SessionDep, settings: SettingsDep
) -> CredentialRead:
    return await credentials_service.update_credential(session, credential_id, body, settings)


@router.delete("/{credential_id}", response_model=None, status_code=status.HTTP_204_NO_CONTENT)
async def delete_credential(
    credential_id: uuid.UUID, session: SessionDep, force: bool = False
) -> None:
    await credentials_service.delete_credential(session, credential_id, force)
