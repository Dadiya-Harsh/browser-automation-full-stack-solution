import uuid
from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict

from app.models.enums import DocStatus, ProfileType


class DocumentAccepted(BaseModel):
    """Response to an upload: extraction is still running."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    filename: str
    status: DocStatus
    created_at: datetime


class ExtractRequest(BaseModel):
    profile_type_hint: ProfileType | None = None


class ExtractAccepted(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    status: DocStatus


class DocumentSummary(BaseModel):
    """A document without its extracted data, for lists."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    filename: str
    mime_type: str
    size_bytes: int
    status: DocStatus
    profile_type_hint: ProfileType | None
    error: str | None
    created_at: datetime


class DocumentRead(DocumentSummary):
    extracted_data: dict[str, Any] | None
