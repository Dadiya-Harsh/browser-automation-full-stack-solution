import uuid
from datetime import datetime
from enum import StrEnum
from typing import Any

from pydantic import BaseModel, Field

from app.models.enums import MappingSourceType
from app.schemas.extraction import Confidence


class MappingMethod(StrEnum):
    RULE = "rule"
    AI = "ai"
    CACHE = "cache"


class MappingResultStatus(StrEnum):
    FILLED = "filled"
    FAILED = "failed"
    SKIPPED = "skipped"


class MappingSource(BaseModel):
    type: MappingSourceType
    id: uuid.UUID
    name: str


class MappingLogSummaryCounts(BaseModel):
    total: int
    filled: int
    failed: int
    skipped: int
    edited: int


class MappingLogSummary(BaseModel):
    id: uuid.UUID
    page_url: str
    page_title: str | None
    source: MappingSource
    token_name: str | None
    summary: MappingLogSummaryCounts
    confirmed: bool
    created_at: datetime


class MappingFieldDetail(BaseModel):
    field_id: str
    label: str | None = None
    name: str | None = None
    type: str
    proposed_value: Any = None
    display_value: str | None = None
    source_key: str | None = None
    confidence: Confidence
    method: MappingMethod
    note: str | None = None
    final_value: Any = None
    edited: bool = False
    result: MappingResultStatus | None = None
    error: str | None = None


class MappingLogDetail(MappingLogSummary):
    fields: list[MappingFieldDetail] = Field(default_factory=list)
