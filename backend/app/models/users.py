import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, String, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import (
    Base,
    CreatedAtMixin,
    UpdatedAtMixin,
    UUIDPrimaryKeyMixin,
    enum_type,
)
from app.models.enums import TokenSource, UserRole


class User(UUIDPrimaryKeyMixin, UpdatedAtMixin, Base):
    __tablename__ = "users"

    email: Mapped[str] = mapped_column(String(320), unique=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    role: Mapped[UserRole] = mapped_column(
        enum_type(UserRole, "role"), default=UserRole.USER, server_default=UserRole.USER.value
    )


class ApiToken(UUIDPrimaryKeyMixin, CreatedAtMixin, Base):
    """Extension token. Only the SHA-256 hash is stored; `prefix` tells tokens apart in the UI."""

    __tablename__ = "api_tokens"

    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(100))
    prefix: Mapped[str] = mapped_column(String(16))
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    scopes: Mapped[list[str]] = mapped_column(JSONB, default=list, server_default=text("'[]'"))
    created_via: Mapped[TokenSource] = mapped_column(
        enum_type(TokenSource, "created_via"),
        default=TokenSource.MANUAL,
        server_default=TokenSource.MANUAL.value,
    )
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Credential(UUIDPrimaryKeyMixin, UpdatedAtMixin, Base):
    """Portal login. `password_encrypted` holds Fernet ciphertext only (services/crypto.py)."""

    __tablename__ = "credentials"

    name: Mapped[str] = mapped_column(String(100))
    site_url: Mapped[str] = mapped_column(String(2048))
    username: Mapped[str] = mapped_column(String(255))
    password_encrypted: Mapped[str] = mapped_column(String)
    storage_state_path: Mapped[str | None] = mapped_column(String(1024))
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
