"""Run guards and the circuit breaker. Every limit comes from settings and is checked here.

`RunGuard` lives for one run: it counts steps and heals and watches the clock. The breaker is
stored on the workflow: a step that fails in N runs in a row disables the workflow and flags it
until `POST /workflows/{id}/reset-breaker`.
"""

import logging
import time
import uuid
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass, field

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import Settings
from app.models import Workflow, WorkflowStep

logger = logging.getLogger(__name__)

SECONDS_PER_MINUTE = 60
REASON_MAX_STEPS = "max_steps_exceeded"
REASON_MAX_RUN_TIME = "max_run_time_exceeded"
REASON_HEAL_BUDGET = "heal_budget_exhausted"
REASON_BREAKER = "breaker_tripped"
REASON_TAKEOVER_TIMEOUT = "takeover_timeout"
REASON_WORKFLOW_INACTIVE = "workflow_inactive"
SCOPE_STEP = "step"
SCOPE_RUN = "run"


class GuardViolation(Exception):
    """A run limit was hit. `reason` is a stable code stored as the run's error."""

    def __init__(self, reason: str, message: str) -> None:
        super().__init__(message)
        self.reason = reason


class HealBudgetExhausted(GuardViolation):
    """No AI attempts left for the step or the run. The healer stops and the runner pauses the
    run for a human; with takeover turned off the run fails with this reason instead."""

    def __init__(self, scope: str, step_id: uuid.UUID | None = None) -> None:
        super().__init__(REASON_HEAL_BUDGET, f"heal budget exhausted for the {scope}")
        self.scope = scope
        self.step_id = step_id


@dataclass
class RunGuard:
    max_steps: int
    max_run_seconds: float
    max_heals_per_step: int
    max_heals_per_run: int
    clock: Callable[[], float] = time.monotonic
    started_at: float = field(init=False)
    steps_started: int = field(default=0, init=False)
    heals_by_step: Counter[uuid.UUID] = field(default_factory=Counter, init=False)

    def __post_init__(self) -> None:
        self.started_at = self.clock()

    @classmethod
    def from_settings(
        cls, settings: Settings, clock: Callable[[], float] = time.monotonic
    ) -> "RunGuard":
        return cls(
            max_steps=settings.max_steps_per_run,
            max_run_seconds=settings.max_run_minutes * SECONDS_PER_MINUTE,
            max_heals_per_step=settings.max_ai_attempts_per_step,
            max_heals_per_run=settings.max_ai_attempts_per_run,
            clock=clock,
        )

    @property
    def heals_used(self) -> int:
        return sum(self.heals_by_step.values())

    def remaining_seconds(self) -> float:
        """Time left in the run; the runner caps each step's execution at this."""
        return max(0.0, self.max_run_seconds - (self.clock() - self.started_at))

    def credit_pause(self, seconds: float) -> None:
        """Time spent waiting for a human is not run time: move the start forward by it."""
        self.started_at += max(0.0, seconds)

    def start_step(self) -> None:
        """Call before each top-level step. Raises when the step or time limit is reached."""
        if self.remaining_seconds() <= 0:
            raise GuardViolation(REASON_MAX_RUN_TIME, "run exceeded its maximum run time")
        if self.steps_started >= self.max_steps:
            raise GuardViolation(REASON_MAX_STEPS, "run exceeded its maximum number of steps")
        self.steps_started += 1

    def check_heal(self, step_id: uuid.UUID) -> None:
        """Call before an AI attempt. Raises `HealBudgetExhausted` when none is left."""
        if self.heals_by_step[step_id] >= self.max_heals_per_step:
            raise HealBudgetExhausted(SCOPE_STEP, step_id)
        if self.heals_used >= self.max_heals_per_run:
            raise HealBudgetExhausted(SCOPE_RUN, step_id)

    def record_heal(self, step_id: uuid.UUID) -> None:
        """Call once per AI attempt, successful or not."""
        self.heals_by_step[step_id] += 1


@dataclass
class TakeoverGuard:
    """The clock of one pause. An unanswered pause fails the run after `timeout_seconds`."""

    timeout_seconds: float
    clock: Callable[[], float] = time.monotonic
    started_at: float = field(init=False)

    def __post_init__(self) -> None:
        self.started_at = self.clock()

    @classmethod
    def from_settings(
        cls, settings: Settings, clock: Callable[[], float] = time.monotonic
    ) -> "TakeoverGuard":
        return cls(settings.takeover_timeout_minutes * SECONDS_PER_MINUTE, clock)

    def restart(self) -> None:
        """A human started the takeover: they get a fresh window to finish."""
        self.started_at = self.clock()

    def elapsed_seconds(self) -> float:
        return self.clock() - self.started_at

    def check(self) -> None:
        if self.elapsed_seconds() >= self.timeout_seconds:
            raise GuardViolation(
                REASON_TAKEOVER_TIMEOUT, "nobody answered the paused run before the timeout"
            )


def ensure_runnable(workflow: Workflow) -> None:
    """A tripped or disabled workflow must not start, even from a run queued before the trip."""
    if workflow.breaker_tripped:
        raise GuardViolation(REASON_BREAKER, "workflow breaker is tripped")
    if not workflow.is_active:
        raise GuardViolation(REASON_WORKFLOW_INACTIVE, "workflow is not active")


async def apply_run_result(
    session: AsyncSession,
    workflow_id: uuid.UUID,
    *,
    failed_step_id: uuid.UUID | None,
    threshold: int,
) -> bool:
    """Update step failure counters inside the caller's transaction; True when this run tripped.

    A passing run clears every counter. A failing step adds one and the steps that ran before it
    are cleared, so only the same step failing run after run counts. Pass `failed_step_id=None`
    for a success; skip the call for runs that failed for reasons that are not the step's fault.
    The workflow and its steps are row-locked so runs finishing together cannot overwrite each
    other's counts.
    """
    workflow = await session.scalar(
        select(Workflow).where(Workflow.id == workflow_id).with_for_update()
    )
    if workflow is None:
        return False
    steps = (
        await session.scalars(
            select(WorkflowStep)
            .where(WorkflowStep.workflow_id == workflow_id)
            .order_by(WorkflowStep.id)
            .with_for_update()
        )
    ).all()
    for step in steps:
        step.consecutive_failures = (
            step.consecutive_failures + 1 if step.id == failed_step_id else 0
        )
    tripped = any(s.consecutive_failures >= threshold for s in steps)
    if not tripped or workflow.breaker_tripped:
        return False
    workflow.breaker_tripped = True
    workflow.is_active = False
    logger.warning("circuit breaker tripped", extra={"workflow_id": str(workflow_id)})
    return True


async def record_run_result(
    factory: async_sessionmaker[AsyncSession],
    workflow_id: uuid.UUID,
    *,
    failed_step_id: uuid.UUID | None,
    threshold: int,
) -> bool:
    """`apply_run_result` in its own transaction."""
    async with factory() as session, session.begin():
        return await apply_run_result(
            session, workflow_id, failed_step_id=failed_step_id, threshold=threshold
        )
