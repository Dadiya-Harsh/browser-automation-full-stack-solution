import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import Boolean, DateTime, ForeignKey, String, Text, func, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, CreatedAtMixin, UpdatedAtMixin, UUIDPrimaryKeyMixin, enum_type
from app.models.enums import MappingSourceType


class ExtensionMapping(UUIDPrimaryKeyMixin, UpdatedAtMixin, Base):
    """What the extension proposed for a page and what was filled. `source_id` points at a profile
    or a document depending on `source_type`, so it is not a foreign key."""

    __tablename__ = "extension_mappings"

    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    token_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("api_tokens.id", ondelete="SET NULL"), index=True
    )
    page_url: Mapped[str] = mapped_column(Text)
    page_title: Mapped[str | None] = mapped_column(Text)
    source_type: Mapped[MappingSourceType] = mapped_column(
        enum_type(MappingSourceType, "source_type"), index=True
    )
    source_id: Mapped[uuid.UUID] = mapped_column(index=True)
    fields: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, server_default=text("'[]'"))
    results: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, server_default=text("'[]'"))
    confirmed: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))


class WorkerHeartbeat(UUIDPrimaryKeyMixin, CreatedAtMixin, Base):
    """One row per worker process; the health check reads `last_seen_at`."""

    __tablename__ = "worker_heartbeats"

    worker_id: Mapped[str] = mapped_column(String(100), unique=True)
    last_seen_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class Setting(UUIDPrimaryKeyMixin, UpdatedAtMixin, Base):
    """Runtime limits as key/value. Empty by default: code supplies defaults for missing keys."""

    __tablename__ = "settings"

    key: Mapped[str] = mapped_column(String(100), unique=True)
    value: Mapped[Any] = mapped_column(JSONB)
