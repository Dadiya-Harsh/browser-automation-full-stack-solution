"""Types shared by the runner, the step executor and the actions.

They live apart from `steps.py` so `actions.py` can import them without a cycle.
"""

import uuid
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from playwright.async_api import Page

from app.config import Settings, get_settings
from app.models import Credential, Profile, Workflow, WorkflowStep
from app.models.enums import StepStatus

# Fixed width so neither a value nor its length leaks.
MASK = "••••••"


class StepFailure(Exception):
    """A step failed for a reason the engine understands. The message must never hold a secret.

    `fatal` means trying other selectors cannot help (bad template, mismatched text, refused fill).
    """

    def __init__(self, message: str, *, fatal: bool = False) -> None:
        super().__init__(message)
        self.fatal = fatal


@dataclass(frozen=True)
class ResolvedStep:
    """The step's templates after resolution. Values may be secret, so nothing here is printed."""

    value: str | None = field(default=None, repr=False)
    options: dict[str, Any] = field(default_factory=dict, repr=False)
    secrets: frozenset[str] = field(default_factory=frozenset, repr=False)
    uses_password: bool = False
    uses_username: bool = False
    preview: str | None = None

    @property
    def uses_credential(self) -> bool:
        return self.uses_password or self.uses_username


@dataclass
class DownloadInfo:
    filename: str
    path: Path
    size_bytes: int


@dataclass
class RunState:
    """Mutable state that lives for one run: the active frame, extracted rows and secrets seen."""

    frame_selector: str | None = None
    outputs: dict[str, list[dict[str, str]]] = field(default_factory=dict)
    secrets: set[str] = field(default_factory=set, repr=False)


@dataclass
class StepResult:
    status: StepStatus
    used_selector: str | None = None
    value_preview: str | None = None
    attempts: list[dict[str, Any]] = field(default_factory=list)
    error: str | None = None
    error_detail: str | None = None
    page_url: str | None = None
    screenshot_path: str | None = None
    dom_path: str | None = None
    downloads: list[DownloadInfo] = field(default_factory=list)
    output: dict[str, Any] | None = None


StepExecutor = Callable[["StepContext"], Awaitable[StepResult]]
# Extension point for self-healing: called after every deterministic attempt failed. Returns a new
# selector to try, or None to give up. Left unset until the healer feature plugs in.
HealHook = Callable[["StepContext", list[dict[str, Any]]], Awaitable[str | None]]


@dataclass
class StepContext:
    run_id: uuid.UUID
    workflow: Workflow
    step: WorkflowStep
    page: Page
    credential: Credential | None = None
    profile: Profile | None = None
    # Profile file key -> absolute path of the stored document.
    profile_files: Mapping[str, Path] = field(default_factory=dict)
    settings: Settings = field(default_factory=get_settings)
    artifacts_dir: Path = Path("/data/artifacts")
    state: RunState = field(default_factory=RunState)
    heal: HealHook | None = None
    # Step orders of the whole plan, so `paginate` can repeat other steps.
    plan_steps: Mapping[int, WorkflowStep] = field(default_factory=dict)
    # Set per attempt by the executor.
    selector: str | None = None
    resolved: ResolvedStep = field(default_factory=ResolvedStep)
    timeout_ms: int = 0
    run_step: StepExecutor | None = None
    # A saved session was loaded and this step belongs to the login block: skip it when its
    # field is not on the page (the session already logged in).
    session_tolerant: bool = False

    @property
    def value(self) -> str | None:
        return self.resolved.value

    @property
    def options(self) -> dict[str, Any]:
        return self.resolved.options

    @property
    def run_dir(self) -> Path:
        return self.artifacts_dir / str(self.run_id)
