import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, get_db
from app.models import User
from app.schemas.extension import TokenCreate, TokenCreated, TokenList
from app.services import tokens as tokens_service

router = APIRouter(prefix="/tokens", tags=["tokens"])

SessionDep = Annotated[AsyncSession, Depends(get_db)]
UserDep = Annotated[User, Depends(get_current_user)]


@router.get("", response_model=TokenList, status_code=status.HTTP_200_OK)
async def list_tokens(session: SessionDep, user: UserDep) -> TokenList:
    return await tokens_service.list_tokens(session, user)


@router.post("", response_model=TokenCreated, status_code=status.HTTP_201_CREATED)
async def create_token(body: TokenCreate, session: SessionDep, user: UserDep) -> TokenCreated:
    return await tokens_service.create_token(session, user, body)


@router.delete("/{token_id}", response_model=None, status_code=status.HTTP_204_NO_CONTENT)
async def revoke_token(token_id: uuid.UUID, session: SessionDep, user: UserDep) -> None:
    await tokens_service.revoke_token(session, user, token_id)
