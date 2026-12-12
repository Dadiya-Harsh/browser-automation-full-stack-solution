"""Types shared by the runner, the step executor and the actions.

They live apart from `steps.py` so `actions.py` can import them without a cycle.
"""

import uuid
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Protocol

from playwright.async_api import Error as PlaywrightError
from playwright.async_api import Page

from app.config import Settings, get_settings
from app.engine.guards import RunGuard
from app.models import Credential, Profile, Workflow, WorkflowStep
from app.models.enums import StepStatus

# Fixed width so neither a value nor its length leaks.
MASK = "••••••"


class StepFailure(Exception):
    """A step failed for a reason the engine understands. The message must never hold a secret.

    `fatal` means trying other selectors cannot help (bad template, mismatched text, refused fill).
    `blocked_by_popup` marks a popup that the simple close could not close; the healer may know
    how.
    """

    def __init__(
        self, message: str, *, fatal: bool = False, blocked_by_popup: bool = False
    ) -> None:
        super().__init__(message)
        self.fatal = fatal
        self.blocked_by_popup = blocked_by_popup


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


@dataclass(frozen=True)
class FormAnchor:
    """Which form the last successful step worked in, so a heal can stay in that form.

    `index` is the form's position in its document, or -1 for elements outside any form (they
    all count as one shared container). `path`, `form_id` and `form_name` detect a stale anchor
    after the page changed."""

    path: str
    index: int
    form_id: str = ""
    form_name: str = ""


@dataclass
class RunState:
    """Mutable state that lives for one run: the active frame, extracted rows and secrets seen."""

    # Limits for this run. The healer calls `guard.check_heal` / `record_heal` around each AI try.
    guard: RunGuard
    # AI calls made so far in this run; the runner stores it on the run row.
    ai_calls: int = 0
    frame_selector: str | None = None
    outputs: dict[str, list[dict[str, str]]] = field(default_factory=dict)
    secrets: set[str] = field(default_factory=set, repr=False)
    # The form of the last step that passed or healed; the anchor when a heal has no other.
    last_form: FormAnchor | None = None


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
    pruned_dom_path: str | None = None
    heal_id: uuid.UUID | None = None
    # The step failed in a way only a human can settle (healing gave up); the runner may pause.
    needs_human: bool = False


StepExecutor = Callable[["StepContext"], Awaitable[StepResult]]
Failure = StepFailure | PlaywrightError
Attempt = dict[str, Any]
# Runs the step's action with one selector and records the attempt (with the heal id, if any).
PerformAttempt = Callable[[str, uuid.UUID], Awaitable[tuple[StepResult | None, Failure | None]]]


class Healer(Protocol):
    """Self-healing, plugged into the step executor after every deterministic attempt failed."""

    def supports(self, ctx: "StepContext") -> bool:
        """False when AI healing is off or cannot repair this kind of step."""
        ...

    def supports_popup(self) -> bool:
        """False when AI healing is off, so a stuck popup is not worth asking about."""
        ...

    async def heal_modal(self, ctx: "StepContext", attempts: list[Attempt]) -> bool:
        """Ask the AI how to close the blocking popup; True once it is closed."""
        ...

    async def heal_selector(
        self, ctx: "StepContext", perform: PerformAttempt, attempts: list[Attempt]
    ) -> tuple[StepResult | None, Failure | None]:
        """Ask the AI for the step's target, verify it, then run the action through `perform`."""
        ...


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
    state: RunState = field(kw_only=True)
    healer: Healer | None = None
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
