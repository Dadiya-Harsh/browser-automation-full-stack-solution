import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    column,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, CreatedAtMixin, UpdatedAtMixin, UUIDPrimaryKeyMixin, enum_type
from app.models.enums import (
    HealKind,
    HealSource,
    RunStatus,
    RunTrigger,
    StepAction,
    StepStatus,
)

DEFAULT_STEP_TIMEOUT_MS = 8000
PATH_LENGTH = 1024
EMPTY_JSON_ARRAY = text("'[]'")
EMPTY_JSON_OBJECT = text("'{}'")


class Workflow(UUIDPrimaryKeyMixin, UpdatedAtMixin, Base):
    """A saved automation. `modal_handlers` holds popups it learned to close:
    `{id, detect_selector, close_selector, heal_id, created_at}`."""

    __tablename__ = "workflows"

    name: Mapped[str] = mapped_column(String(255))
    description: Mapped[str | None] = mapped_column(Text)
    start_url: Mapped[str] = mapped_column(String(2048))
    credential_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("credentials.id", ondelete="SET NULL"), index=True
    )
    profile_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("profiles.id", ondelete="SET NULL"), index=True
    )
    schedule_cron: Mapped[str | None] = mapped_column(String(100))
    is_active: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default=text("true"), index=True
    )
    breaker_tripped: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false")
    )
    headed: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    modal_handlers: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, default=list, server_default=EMPTY_JSON_ARRAY
    )


class WorkflowStep(UUIDPrimaryKeyMixin, UpdatedAtMixin, Base):
    __tablename__ = "workflow_steps"
    __table_args__ = (
        # Deferred so a reorder can swap two steps inside one transaction.
        UniqueConstraint("workflow_id", "order", deferrable=True, initially="DEFERRED"),
        CheckConstraint(column("order") >= 1, name="order_positive"),
        CheckConstraint(column("timeout_ms") > 0, name="timeout_positive"),
    )

    workflow_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("workflows.id", ondelete="CASCADE"))
    order: Mapped[int] = mapped_column(Integer)
    action: Mapped[StepAction] = mapped_column(enum_type(StepAction, "action"))
    selector: Mapped[str | None] = mapped_column(Text)
    fallback_selectors: Mapped[list[str]] = mapped_column(
        JSONB, default=list, server_default=EMPTY_JSON_ARRAY
    )
    value_template: Mapped[str | None] = mapped_column(Text)
    intent: Mapped[str] = mapped_column(Text)
    frame_selector: Mapped[str | None] = mapped_column(Text)
    timeout_ms: Mapped[int] = mapped_column(
        Integer, default=DEFAULT_STEP_TIMEOUT_MS, server_default=str(DEFAULT_STEP_TIMEOUT_MS)
    )
    requires_approval: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false")
    )
    options: Mapped[dict[str, Any]] = mapped_column(
        JSONB, default=dict, server_default=EMPTY_JSON_OBJECT
    )
    consecutive_failures: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    last_healed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Run(UUIDPrimaryKeyMixin, UpdatedAtMixin, Base):
    """One execution. `workflow_name` is copied so history survives deleting the workflow."""

    __tablename__ = "runs"
    __table_args__ = (
        # Keeps the worker's `FOR UPDATE SKIP LOCKED` claim cheap however many finished runs exist.
        Index("ix_runs_queued_at_queued", "queued_at", postgresql_where=text("status = 'queued'")),
    )

    workflow_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("workflows.id", ondelete="SET NULL"), index=True
    )
    workflow_name: Mapped[str] = mapped_column(String(255))
    status: Mapped[RunStatus] = mapped_column(
        enum_type(RunStatus, "status"),
        default=RunStatus.QUEUED,
        server_default=RunStatus.QUEUED.value,
        index=True,
    )
    trigger: Mapped[RunTrigger] = mapped_column(
        enum_type(RunTrigger, "trigger"),
        default=RunTrigger.MANUAL,
        server_default=RunTrigger.MANUAL.value,
    )
    profile_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("profiles.id", ondelete="SET NULL")
    )
    current_step: Mapped[int | None] = mapped_column(Integer)
    pause_reason: Mapped[str | None] = mapped_column(Text)
    takeover_active: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=text("false")
    )
    # Set by a manual run request. True forces a headed run; null or false use the workflow's.
    headed: Mapped[bool | None] = mapped_column(Boolean)
    ai_calls: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    error: Mapped[str | None] = mapped_column(Text)
    worker_id: Mapped[str | None] = mapped_column(String(100))
    queued_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), index=True
    )
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    trace_path: Mapped[str | None] = mapped_column(String(PATH_LENGTH))


class HealEvent(UUIDPrimaryKeyMixin, UpdatedAtMixin, Base):
    """Every repair attempt, including answers that were rejected. `modal_handler_id` points into
    `workflows.modal_handlers` (JSONB), so it is not a foreign key."""

    __tablename__ = "heal_events"
    __table_args__ = (CheckConstraint(column("confidence").between(0, 1), name="confidence_range"),)

    workflow_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("workflows.id", ondelete="CASCADE"), index=True
    )
    step_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("workflow_steps.id", ondelete="SET NULL"), index=True
    )
    run_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("runs.id", ondelete="SET NULL"), index=True
    )
    kind: Mapped[HealKind] = mapped_column(enum_type(HealKind, "kind"))
    source: Mapped[HealSource] = mapped_column(enum_type(HealSource, "source"))
    old_selector: Mapped[str | None] = mapped_column(Text)
    new_selector: Mapped[str | None] = mapped_column(Text)
    chosen_element: Mapped[str | None] = mapped_column(Text)
    reason: Mapped[str | None] = mapped_column(Text)
    confidence: Mapped[float | None] = mapped_column(Float)
    provider: Mapped[str | None] = mapped_column(String(32))
    model: Mapped[str | None] = mapped_column(String(128))
    prompt_tokens: Mapped[int | None] = mapped_column(Integer)
    completion_tokens: Mapped[int | None] = mapped_column(Integer)
    verified: Mapped[bool] = mapped_column(Boolean)
    rejected_reason: Mapped[str | None] = mapped_column(Text)
    rolled_back: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    modal_handler_id: Mapped[uuid.UUID | None] = mapped_column()


class RunStep(UUIDPrimaryKeyMixin, UpdatedAtMixin, Base):
    """A timeline entry. Action, order and intent are copied from the step so the timeline stays
    readable after the step is edited or deleted."""

    __tablename__ = "run_steps"
    __table_args__ = (UniqueConstraint("run_id", "step_order"),)

    run_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("runs.id", ondelete="CASCADE"))
    step_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("workflow_steps.id", ondelete="SET NULL"), index=True
    )
    step_order: Mapped[int] = mapped_column(Integer)
    action: Mapped[StepAction] = mapped_column(enum_type(StepAction, "action"))
    intent: Mapped[str | None] = mapped_column(Text)
    status: Mapped[StepStatus] = mapped_column(
        enum_type(StepStatus, "status"),
        default=StepStatus.PENDING,
        server_default=StepStatus.PENDING.value,
    )
    used_selector: Mapped[str | None] = mapped_column(Text)
    value_preview: Mapped[str | None] = mapped_column(String(255))
    attempts: Mapped[list[dict[str, Any]]] = mapped_column(
        JSONB, default=list, server_default=EMPTY_JSON_ARRAY
    )
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    duration_ms: Mapped[int | None] = mapped_column(Integer)
    error: Mapped[str | None] = mapped_column(Text)
    error_detail: Mapped[str | None] = mapped_column(Text)
    page_url: Mapped[str | None] = mapped_column(String(2048))
    screenshot_path: Mapped[str | None] = mapped_column(String(PATH_LENGTH))
    dom_path: Mapped[str | None] = mapped_column(String(PATH_LENGTH))
    pruned_dom_path: Mapped[str | None] = mapped_column(String(PATH_LENGTH))
    heal_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("heal_events.id", ondelete="SET NULL"), index=True
    )


class RunDownload(UUIDPrimaryKeyMixin, CreatedAtMixin, Base):
    __tablename__ = "run_downloads"

    run_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("runs.id", ondelete="CASCADE"), index=True)
    step_order: Mapped[int] = mapped_column(Integer)
    filename: Mapped[str] = mapped_column(String(255))
    path: Mapped[str] = mapped_column(String(PATH_LENGTH))
    size_bytes: Mapped[int] = mapped_column(BigInteger)
