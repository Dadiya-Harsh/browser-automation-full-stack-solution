"""Status and type values stored as VARCHAR with a CHECK constraint.

Values match the "Shared enums" section of docs/API.md. Adding a value needs a migration that
replaces the CHECK constraint.
"""

from enum import StrEnum


class UserRole(StrEnum):
    ADMIN = "admin"
    USER = "user"


class TokenSource(StrEnum):
    MANUAL = "manual"
    CONNECT = "connect"


class DocStatus(StrEnum):
    UPLOADED = "uploaded"
    PROCESSING = "processing"
    DONE = "done"
    FAILED = "failed"


class ProfileType(StrEnum):
    CANDIDATE = "candidate"
    VENDOR = "vendor"
    INVOICE = "invoice"
    CUSTOM = "custom"


class StepAction(StrEnum):
    GOTO = "goto"
    CLICK = "click"
    FILL = "fill"
    SELECT = "select"
    CHECK = "check"
    UPLOAD = "upload"
    DOWNLOAD = "download"
    WAIT_FOR = "wait_for"
    SWITCH_FRAME = "switch_frame"
    DISMISS_MODAL = "dismiss_modal"
    EXTRACT_TABLE = "extract_table"
    PAGINATE = "paginate"
    ASSERT_TEXT = "assert_text"


class RunStatus(StrEnum):
    QUEUED = "queued"
    RUNNING = "running"
    PAUSED = "paused"
    SUCCESS = "success"
    FAILED = "failed"
    CANCELLED = "cancelled"


class RunTrigger(StrEnum):
    MANUAL = "manual"
    SCHEDULED = "scheduled"


class StepStatus(StrEnum):
    PENDING = "pending"
    RUNNING = "running"
    PASSED = "passed"
    FAILED = "failed"
    HEALED = "healed"
    SKIPPED = "skipped"


class HealKind(StrEnum):
    SELECTOR = "selector"
    MODAL = "modal"


class HealSource(StrEnum):
    AI = "ai"
    MANUAL = "manual"


class MappingSourceType(StrEnum):
    PROFILE = "profile"
    DOCUMENT = "document"
