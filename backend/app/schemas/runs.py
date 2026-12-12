import uuid
from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field

from app.models.enums import RunStatus, RunTrigger, StepAction, StepStatus
from app.schemas.heals import HealRead


class RunStepRead(BaseModel):
    """A timeline entry. `order` is the stored `step_order`."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    step_id: uuid.UUID | None
    order: int
    action: StepAction
    intent: str | None
    status: StepStatus
    used_selector: str | None
    value_preview: str | None
    started_at: datetime | None
    duration_ms: int | None
    attempts: list[dict[str, Any]]
    error: str | None
    has_screenshot: bool
    has_dom: bool
    heal_id: uuid.UUID | None


class RunStepDetail(RunStepRead):
    error_detail: str | None
    page_url: str | None
    heal: HealRead | None


class RunRead(BaseModel):
    id: uuid.UUID
    workflow_id: uuid.UUID | None
    workflow_name: str
    status: RunStatus
    trigger: RunTrigger
    profile_id: uuid.UUID | None
    current_step: int | None
    steps_total: int
    steps_done: int
    healed_count: int
    ai_calls: int
    pause_reason: str | None
    takeover_active: bool
    error: str | None
    queued_at: datetime
    started_at: datetime | None
    finished_at: datetime | None
    duration_ms: int | None
    has_trace: bool
    download_count: int


class RunDetail(RunRead):
    steps: list[RunStepRead]


class DownloadRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    filename: str
    size_bytes: int
    step_order: int
    created_at: datetime


class DownloadList(BaseModel):
    items: list[DownloadRead]


MAX_SELECTOR_LENGTH = 2000


class ResumeRequest(BaseModel):
    """`mark_step_done`: the human finished the stuck step. False retries it."""

    mark_step_done: bool
    new_selector: str | None = Field(default=None, min_length=1, max_length=MAX_SELECTOR_LENGTH)


class LiveTicket(BaseModel):
    ws_url: str
    view_only: bool
    expires_at: datetime
