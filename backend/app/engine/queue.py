"""Run queue and worker liveness, all in Postgres: claim, heartbeat and dead-worker recovery."""

import logging
import uuid
from datetime import timedelta

from sqlalchemy import func, or_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.models import Run, WorkerHeartbeat
from app.models.enums import RunStatus

logger = logging.getLogger(__name__)

SessionFactory = async_sessionmaker[AsyncSession]

WORKER_STOPPED = "worker_stopped"
CANCELLED_BY_USER = "cancelled_by_user"
ACTIVE_STATUSES = (RunStatus.RUNNING, RunStatus.PAUSED)


async def claim_next_run(factory: SessionFactory, worker_id: str) -> Run | None:
    """Take the oldest queued run. `SKIP LOCKED` makes concurrent claimers pick different rows."""
    async with factory() as session, session.begin():
        run = (
            await session.scalars(
                select(Run)
                .where(Run.status == RunStatus.QUEUED)
                .order_by(Run.queued_at)
                .limit(1)
                .with_for_update(skip_locked=True)
            )
        ).first()
        if run is None:
            return None
        run.status = RunStatus.RUNNING
        run.worker_id = worker_id
        run.started_at = func.now()
        run_id = run.id
    async with factory() as session:
        # Reload so started_at holds the database time instead of the SQL expression.
        return await session.get(Run, run_id)


async def upsert_heartbeat(factory: SessionFactory, worker_id: str) -> None:
    statement = insert(WorkerHeartbeat).values(worker_id=worker_id, last_seen_at=func.now())
    statement = statement.on_conflict_do_update(
        index_elements=[WorkerHeartbeat.worker_id], set_={"last_seen_at": func.now()}
    )
    async with factory() as session, session.begin():
        await session.execute(statement)


async def recover_stale_runs(
    factory: SessionFactory, stale_after_seconds: float
) -> list[uuid.UUID]:
    """Fail runs whose worker stopped heartbeating.

    They are failed, not requeued: steps may already have submitted a form, and running them again
    could submit it twice.
    """
    cutoff = func.now() - timedelta(seconds=stale_after_seconds)
    live_workers = select(WorkerHeartbeat.worker_id).where(WorkerHeartbeat.last_seen_at > cutoff)
    statement = (
        update(Run)
        .where(
            Run.status.in_(ACTIVE_STATUSES),
            or_(Run.worker_id.is_(None), Run.worker_id.not_in(live_workers)),
        )
        .values(
            status=RunStatus.FAILED,
            error=WORKER_STOPPED,
            finished_at=func.now(),
            takeover_active=False,
        )
        .returning(Run.id)
    )
    async with factory() as session, session.begin():
        recovered = list((await session.scalars(statement)).all())
    for run_id in recovered:
        logger.warning("recovered run from a dead worker", extra={"run_id": str(run_id)})
    return recovered
