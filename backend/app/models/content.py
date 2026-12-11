import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import BigInteger, DateTime, ForeignKey, String, Text, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, UpdatedAtMixin, UUIDPrimaryKeyMixin, enum_type
from app.models.enums import DocStatus, ProfileType


class Document(UUIDPrimaryKeyMixin, UpdatedAtMixin, Base):
    """An uploaded file. The file stays on disk at `storage_path`; extraction results live here."""

    __tablename__ = "documents"

    filename: Mapped[str] = mapped_column(String(255))
    mime_type: Mapped[str] = mapped_column(String(127))
    size_bytes: Mapped[int] = mapped_column(BigInteger)
    storage_path: Mapped[str] = mapped_column(String(1024))
    status: Mapped[DocStatus] = mapped_column(
        enum_type(DocStatus, "status"),
        default=DocStatus.UPLOADED,
        server_default=DocStatus.UPLOADED.value,
        index=True,
    )
    profile_type_hint: Mapped[ProfileType | None] = mapped_column(
        enum_type(ProfileType, "profile_type_hint")
    )
    extracted_text: Mapped[str | None] = mapped_column(Text)
    extracted_data: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    error: Mapped[str | None] = mapped_column(Text)


class Profile(UUIDPrimaryKeyMixin, UpdatedAtMixin, Base):
    """Structured data used to fill forms. `files` maps a key to a document id."""

    __tablename__ = "profiles"

    name: Mapped[str] = mapped_column(String(255))
    type: Mapped[ProfileType] = mapped_column(enum_type(ProfileType, "type"), index=True)
    data: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, server_default=text("'{}'"))
    files: Mapped[dict[str, str]] = mapped_column(JSONB, default=dict, server_default=text("'{}'"))
    source_document_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("documents.id", ondelete="SET NULL"), index=True
    )
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
