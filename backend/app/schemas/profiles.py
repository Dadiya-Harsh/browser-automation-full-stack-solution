import uuid
from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, computed_field, field_validator

from app.models.enums import ProfileType

MAX_NAME_LENGTH = 255
MAX_DATA_KEYS = 200
MAX_KEY_LENGTH = 100
MAX_STRING_LENGTH = 5000
MAX_LIST_ITEMS = 200
MAX_FILES = 50

Scalar = str | int | float | bool | None


def _check_scalar(value: Any, path: str) -> None:
    if isinstance(value, str):
        if len(value) > MAX_STRING_LENGTH:
            raise ValueError(f"{path} is longer than {MAX_STRING_LENGTH} characters")
    elif value is not None and not isinstance(value, int | float | bool):
        raise ValueError(f"{path} must be a string, number, boolean, null or a list of those")


def _check_value(value: Any, path: str) -> None:
    if isinstance(value, list):
        if len(value) > MAX_LIST_ITEMS:
            raise ValueError(f"{path} has more than {MAX_LIST_ITEMS} items")
        for item in value:
            _check_scalar(item, path)
    else:
        _check_scalar(value, path)


def _check_key(key: str, path: str) -> None:
    if not key or len(key) > MAX_KEY_LENGTH:
        raise ValueError(f"{path}: keys must be 1 to {MAX_KEY_LENGTH} characters")


def validate_profile_data(data: dict[str, Any]) -> dict[str, Any]:
    """Accept a flat or one-level-nested object, as docs/API.md defines `data`."""
    if len(data) > MAX_DATA_KEYS:
        raise ValueError(f"data has more than {MAX_DATA_KEYS} keys")
    for key, value in data.items():
        _check_key(key, "data")
        if isinstance(value, dict):
            for inner_key, inner_value in value.items():
                _check_key(inner_key, f"data.{key}")
                _check_value(inner_value, f"data.{key}.{inner_key}")
        else:
            _check_value(value, f"data.{key}")
    return data


def validate_profile_files(files: dict[str, uuid.UUID]) -> dict[str, uuid.UUID]:
    if len(files) > MAX_FILES:
        raise ValueError(f"files has more than {MAX_FILES} entries")
    for key in files:
        _check_key(key, "files")
    return files


class ProfileCreate(BaseModel):
    name: str = Field(min_length=1, max_length=MAX_NAME_LENGTH)
    type: ProfileType
    data: dict[str, Any] = Field(default_factory=dict)
    files: dict[str, uuid.UUID] = Field(default_factory=dict)
    source_document_id: uuid.UUID | None = None

    _check_data = field_validator("data")(validate_profile_data)
    _check_files = field_validator("files")(validate_profile_files)


class ProfileUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=MAX_NAME_LENGTH)
    type: ProfileType | None = None
    data: dict[str, Any] | None = None
    files: dict[str, uuid.UUID] | None = None

    @field_validator("name", "type", "data", "files")
    @classmethod
    def _not_null(cls, value: Any) -> Any:
        if value is None:
            raise ValueError("must not be null")
        return value

    @field_validator("data")
    @classmethod
    def _check_data(cls, value: dict[str, Any]) -> dict[str, Any]:
        return validate_profile_data(value)

    @field_validator("files")
    @classmethod
    def _check_files(cls, value: dict[str, uuid.UUID]) -> dict[str, uuid.UUID]:
        return validate_profile_files(value)


class ProfileRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    type: ProfileType
    data: dict[str, Any]
    files: dict[str, str]
    source_document_id: uuid.UUID | None
    last_used_at: datetime | None
    created_at: datetime
    updated_at: datetime

    @computed_field  # type: ignore[prop-decorator]
    @property
    def field_count(self) -> int:
        return len(self.data)
