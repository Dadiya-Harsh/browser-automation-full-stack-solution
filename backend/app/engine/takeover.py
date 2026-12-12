"""Pausing a run for a human and waiting for the answer.

The run row is the whole protocol: the worker sets `paused`, the API sets `takeover_active` and
then `running` again (see `services/takeover.py`), or `cancelled`. The wait ends on resume,
cancel, worker shutdown or the timeout from `guards.TakeoverGuard`.
"""

import asyncio
import logging
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from enum import StrEnum

from sqlalchemy import func, select, update

from app.engine import guards
from app.engine.queue import SessionFactory
from app.models import Run, RunStep
from app.models.enums import RunStatus, StepStatus

logger = logging.getLogger(__name__)

MAX_PAUSE_REASON_LENGTH = 500


class ResolutionKind(StrEnum):
    RESUMED = "resumed"
    ENDED = "ended"
    STOPPED = "stopped"
    TIMED_OUT = "timed_out"


@dataclass(frozen=True)
class Resolution:
    kind: ResolutionKind
    # For RESUMED: the human finished the stuck step (true) or wants it retried (false).
    step_done: bool = False


async def pause_run(factory: SessionFactory, run_id: uuid.UUID, reason: str) -> bool:
    """Set `paused` unless the run was cancelled meanwhile. False means it is no longer running."""
    async with factory() as session, session.begin():
        result = await session.execute(
            update(Run)
            .where(Run.id == run_id, Run.status == RunStatus.RUNNING)
            .values(
                status=RunStatus.PAUSED,
                pause_reason=reason[:MAX_PAUSE_REASON_LENGTH],
                takeover_active=False,
            )
        )
    paused = bool(result.rowcount)  # type: ignore[attr-defined]
    if paused:
        logger.info("run paused for a human", extra={"run_id": str(run_id)})
    return paused


async def _time_out(factory: SessionFactory, run_id: uuid.UUID) -> bool:
    """Fail the run only if it is still paused: a resume that committed first wins."""
    async with factory() as session, session.begin():
        result = await session.execute(
            update(Run)
            .where(Run.id == run_id, Run.status == RunStatus.PAUSED)
            .values(
                status=RunStatus.FAILED,
                error=guards.REASON_TAKEOVER_TIMEOUT,
                finished_at=func.now(),
                takeover_active=False,
                pause_reason=None,
            )
        )
    return bool(result.rowcount)  # type: ignore[attr-defined]


async def _read(
    factory: SessionFactory, run_id: uuid.UUID, step_order: int
) -> tuple[RunStatus | None, bool, bool]:
    """The run's status, whether a takeover is active and whether the stuck step is still failed."""
    async with factory() as session:
        row = (
            await session.execute(select(Run.status, Run.takeover_active).where(Run.id == run_id))
        ).first()
        step_status = await session.scalar(
            select(RunStep.status).where(RunStep.run_id == run_id, RunStep.step_order == step_order)
        )
    if row is None:
        return None, False, True
    return row[0], row[1], step_status == StepStatus.FAILED


async def wait_for_resume(
    factory: SessionFactory,
    run_id: uuid.UUID,
    step_order: int,
    *,
    guard: guards.TakeoverGuard,
    poll_interval_seconds: float,
    should_stop: Callable[[], bool],
) -> Resolution:
    takeover_seen = False
    while True:
        status, takeover_active, still_failed = await _read(factory, run_id, step_order)
        if status == RunStatus.RUNNING:
            return Resolution(ResolutionKind.RESUMED, step_done=not still_failed)
        if status != RunStatus.PAUSED:
            return Resolution(ResolutionKind.ENDED)
        if should_stop():
            return Resolution(ResolutionKind.STOPPED)
        if takeover_active and not takeover_seen:
            takeover_seen = True
            guard.restart()
        try:
            guard.check()
        except guards.GuardViolation:
            if await _time_out(factory, run_id):
                logger.warning("paused run timed out", extra={"run_id": str(run_id)})
                return Resolution(ResolutionKind.TIMED_OUT)
            continue  # The run changed under us; read it again to see how.
        await asyncio.sleep(poll_interval_seconds)
