"""Cron schedules: APScheduler inside the worker inserts queued runs for scheduled workflows."""

import logging
import uuid

from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.cron import CronTrigger
from sqlalchemy import select, text

from app.engine.queue import SessionFactory
from app.models import Run, Workflow
from app.models.enums import RunStatus, RunTrigger

logger = logging.getLogger(__name__)

JOB_PREFIX = "workflow-"
RESYNC_JOB_ID = "schedule-resync"
SCHEDULE_TIMEZONE = "UTC"
OPEN_STATUSES = (RunStatus.QUEUED, RunStatus.RUNNING, RunStatus.PAUSED)


async def enqueue_scheduled_run(
    factory: SessionFactory, workflow_id: uuid.UUID
) -> uuid.UUID | None:
    """Insert a queued run, unless the workflow is off or already has an open run.

    Every worker has a scheduler, so a transaction-level advisory lock serializes them: the second
    one sees the first one's queued run and skips.
    """
    async with factory() as session, session.begin():
        await session.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"),
            {"key": f"schedule:{workflow_id}"},
        )
        workflow = await session.get(Workflow, workflow_id)
        if workflow is None or not workflow.is_active or workflow.breaker_tripped:
            return None
        open_run = (
            await session.scalars(
                select(Run.id)
                .where(Run.workflow_id == workflow_id, Run.status.in_(OPEN_STATUSES))
                .limit(1)
            )
        ).first()
        if open_run is not None:
            logger.info(
                "scheduled run skipped, one is already open",
                extra={"workflow_id": str(workflow_id)},
            )
            return None
        run = Run(
            workflow_id=workflow.id,
            workflow_name=workflow.name,
            status=RunStatus.QUEUED,
            trigger=RunTrigger.SCHEDULED,
            profile_id=workflow.profile_id,
        )
        session.add(run)
        await session.flush()
        logger.info(
            "scheduled run queued", extra={"workflow_id": str(workflow_id), "run_id": str(run.id)}
        )
        return run.id


class ScheduleSync:
    """Keeps the scheduler's jobs equal to the workflows that have a cron expression."""

    def __init__(self, factory: SessionFactory, scheduler: AsyncIOScheduler | None = None) -> None:
        self._factory = factory
        self.scheduler = scheduler or AsyncIOScheduler(timezone=SCHEDULE_TIMEZONE)
        self._crons: dict[str, str] = {}

    async def sync(self) -> None:
        async with self._factory() as session:
            rows = (
                await session.execute(
                    select(Workflow.id, Workflow.schedule_cron).where(
                        Workflow.schedule_cron.is_not(None),
                        Workflow.is_active.is_(True),
                        Workflow.breaker_tripped.is_(False),
                    )
                )
            ).all()
        wanted = {f"{JOB_PREFIX}{workflow_id}": (workflow_id, cron) for workflow_id, cron in rows}
        for job_id in set(self._crons) - set(wanted):
            self.scheduler.remove_job(job_id)
            del self._crons[job_id]
        for job_id, (workflow_id, cron) in wanted.items():
            if self._crons.get(job_id) != cron:
                self._schedule(job_id, workflow_id, cron)

    def _schedule(self, job_id: str, workflow_id: uuid.UUID, cron: str) -> None:
        try:
            trigger = CronTrigger.from_crontab(cron, timezone=SCHEDULE_TIMEZONE)
        except ValueError:
            logger.warning(
                "invalid cron expression, workflow not scheduled",
                extra={"workflow_id": str(workflow_id)},
            )
            return
        if self.scheduler.get_job(job_id) is not None:
            self.scheduler.remove_job(job_id)
        self.scheduler.add_job(
            enqueue_scheduled_run,
            trigger,
            args=[self._factory, workflow_id],
            id=job_id,
            coalesce=True,
            max_instances=1,
        )
        self._crons[job_id] = cron

    def start(self, resync_interval_seconds: float) -> None:
        self.scheduler.add_job(
            self.sync,
            "interval",
            seconds=resync_interval_seconds,
            id=RESYNC_JOB_ID,
            replace_existing=True,
        )
        self.scheduler.start()

    def shutdown(self) -> None:
        self.scheduler.shutdown(wait=False)
