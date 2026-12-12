import uuid
from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, StringConstraints

from app.models.enums import TokenSource

MAX_TOKEN_NAME_LENGTH = 100


class TokenCreate(BaseModel):
    name: Annotated[
        str,
        StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_TOKEN_NAME_LENGTH),
    ]


class TokenRead(BaseModel):
    """Has no token or hash field of any kind, so a secret can't be serialized by accident."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    prefix: str
    scopes: list[str]
    created_via: TokenSource
    last_used_at: datetime | None
    created_at: datetime


class TokenList(BaseModel):
    items: list[TokenRead]


class TokenCreated(BaseModel):
    """The only response that carries the plain token."""

    id: uuid.UUID
    name: str
    token: str
    prefix: str
    scopes: list[str]
    created_at: datetime


class ExtensionStatus(BaseModel):
    connected: bool
    last_seen_at: datetime | None
    active_tokens: int


class ExtensionUser(BaseModel):
    id: uuid.UUID
    email: str


class ExtensionTokenInfo(BaseModel):
    id: uuid.UUID
    name: str
    scopes: list[str]


class ExtensionMe(BaseModel):
    user: ExtensionUser
    token: ExtensionTokenInfo
