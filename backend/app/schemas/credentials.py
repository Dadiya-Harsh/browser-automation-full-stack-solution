import uuid
from datetime import datetime
from typing import Self
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, SecretStr, field_validator, model_validator

MAX_NAME_LENGTH = 100
MAX_SITE_URL_LENGTH = 2048
MAX_USERNAME_LENGTH = 255
MAX_PASSWORD_LENGTH = 1024
ALLOWED_URL_SCHEMES = ("http", "https")


def _validate_site_url(value: str) -> str:
    value = value.strip()
    try:
        parts = urlsplit(value)
        host = parts.hostname
    except ValueError as exc:
        raise ValueError("site_url must be a valid URL") from exc
    if parts.scheme not in ALLOWED_URL_SCHEMES or not host:
        raise ValueError("site_url must be a valid http(s) URL with a host")
    return value


class CredentialCreate(BaseModel):
    name: str = Field(min_length=1, max_length=MAX_NAME_LENGTH)
    site_url: str = Field(min_length=1, max_length=MAX_SITE_URL_LENGTH)
    username: str = Field(min_length=1, max_length=MAX_USERNAME_LENGTH)
    # SecretStr keeps the value out of repr() and validation error echoes.
    password: SecretStr = Field(min_length=1, max_length=MAX_PASSWORD_LENGTH)

    @field_validator("site_url")
    @classmethod
    def _check_site_url(cls, value: str) -> str:
        return _validate_site_url(value)


class CredentialUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=MAX_NAME_LENGTH)
    site_url: str | None = Field(default=None, min_length=1, max_length=MAX_SITE_URL_LENGTH)
    username: str | None = Field(default=None, min_length=1, max_length=MAX_USERNAME_LENGTH)
    password: SecretStr | None = Field(default=None, min_length=1, max_length=MAX_PASSWORD_LENGTH)
    clear_session: bool = False

    @field_validator("site_url")
    @classmethod
    def _check_site_url(cls, value: str | None) -> str | None:
        return None if value is None else _validate_site_url(value)

    @model_validator(mode="after")
    def _no_explicit_nulls(self) -> Self:
        for field in ("name", "site_url", "username", "password"):
            if field in self.model_fields_set and getattr(self, field) is None:
                raise ValueError(f"{field} can't be null")
        return self


class CredentialRead(BaseModel):
    """Has no password field of any kind, so a password can't be serialized by accident."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    site_url: str
    username: str
    has_password: bool
    has_saved_session: bool
    last_used_at: datetime | None
    created_at: datetime
