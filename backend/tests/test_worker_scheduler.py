import asyncio

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.engine.scheduler import JOB_PREFIX, ScheduleSync, enqueue_scheduled_run
from app.models import Run, Workflow
from app.models.enums import RunStatus, RunTrigger
from tests.worker_helpers import add_run, add_workflow

Factory = async_sessionmaker[AsyncSession]
EVERY_MINUTE = "* * * * *"


async def _runs(factory: Factory) -> list[Run]:
    async with factory() as session:
        return list((await session.scalars(select(Run))).all())


async def test_enqueue_inserts_a_queued_scheduled_run(session_factory: Factory) -> None:
    workflow = await add_workflow(session_factory, schedule_cron=EVERY_MINUTE)

    run_id = await enqueue_scheduled_run(session_factory, workflow.id)

    [run] = await _runs(session_factory)
    assert run.id == run_id
    assert run.status == RunStatus.QUEUED
    assert run.trigger == RunTrigger.SCHEDULED
    assert run.workflow_name == workflow.name


async def test_enqueue_skips_inactive_workflows(session_factory: Factory) -> None:
    workflow = await add_workflow(session_factory, is_active=False)

    assert await enqueue_scheduled_run(session_factory, workflow.id) is None
    assert await _runs(session_factory) == []


async def test_concurrent_schedulers_queue_only_one_run(session_factory: Factory) -> None:
    workflow = await add_workflow(session_factory)

    await asyncio.gather(*(enqueue_scheduled_run(session_factory, workflow.id) for _ in range(4)))

    assert len(await _runs(session_factory)) == 1


async def test_enqueue_skips_when_a_run_is_already_open(session_factory: Factory) -> None:
    workflow = await add_workflow(session_factory)
    await add_run(session_factory, workflow, status=RunStatus.RUNNING)

    assert await enqueue_scheduled_run(session_factory, workflow.id) is None


async def test_sync_schedules_updates_and_removes_jobs(session_factory: Factory) -> None:
    workflow = await add_workflow(session_factory, schedule_cron=EVERY_MINUTE)
    await add_workflow(session_factory)  # no cron: never scheduled
    sync = ScheduleSync(session_factory)
    job_id = f"{JOB_PREFIX}{workflow.id}"

    await sync.sync()
    assert [job.id for job in sync.scheduler.get_jobs()] == [job_id]

    async with session_factory() as session, session.begin():
        stored = await session.get(Workflow, workflow.id)
        assert stored is not None
        stored.schedule_cron = "0 3 * * *"
    await sync.sync()
    assert "hour='3'" in str(sync.scheduler.get_job(job_id).trigger)  # type: ignore[union-attr]

    async with session_factory() as session, session.begin():
        stored = await session.get(Workflow, workflow.id)
        assert stored is not None
        stored.schedule_cron = None
    await sync.sync()
    assert sync.scheduler.get_jobs() == []
