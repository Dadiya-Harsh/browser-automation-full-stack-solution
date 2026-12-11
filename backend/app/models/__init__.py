"""Importing this package registers every table on `Base.metadata` (Alembic relies on that)."""

from app.models.automation import (
    HealEvent,
    Run,
    RunDownload,
    RunStep,
    Workflow,
    WorkflowStep,
)
from app.models.base import Base
from app.models.content import Document, Profile
from app.models.platform import ExtensionMapping, Setting, WorkerHeartbeat
from app.models.users import ApiToken, Credential, User

__all__ = [
    "ApiToken",
    "Base",
    "Credential",
    "Document",
    "ExtensionMapping",
    "HealEvent",
    "Profile",
    "Run",
    "RunDownload",
    "RunStep",
    "Setting",
    "User",
    "WorkerHeartbeat",
    "Workflow",
    "WorkflowStep",
]
