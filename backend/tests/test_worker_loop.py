import asyncio
import logging
from collections.abc import Sequence
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import Settings, get_settings
from app.engine.display import REASON_DISPLAY_UNAVAILABLE, DisplayManager
from app.engine.queue import WORKER_STOPPED
from app.engine.steps import StepContext, StepResult
from app.engine.worker import Worker
from app.models import Run
from app.models.enums import RunStatus, StepStatus
from tests.test_worker_runner import FakeContext, FakeContexts
from tests.worker_helpers import add_run, add_workflow

Factory = async_sessionmaker[AsyncSession]
TIMEOUT = 10
LAST_STEP = 2


def _settings(tmp_path: Path, **overrides: Any) -> Settings:
    values = {
        "artifacts_dir": tmp_path,
        "worker_poll_interval_seconds": 0.05,
        "worker_heartbeat_interval_seconds": 0.05,
        **overrides,
    }
    return get_settings().model_copy(update=values)


async def _status(factory: Factory, run: Run) -> RunStatus:
    async with factory() as session:
        row = await session.get(Run, run.id)
    assert row is not None
    return row.status


async def test_worker_claims_runs_executes_them_and_finishes_in_flight_work_on_stop(
    session_factory: Factory, tmp_path: Path
) -> None:
    last_step_started = asyncio.Event()

    async def executor(ctx: StepContext) -> StepResult:
        if ctx.step.order == LAST_STEP:
            last_step_started.set()
        return StepResult(status=StepStatus.PASSED)

    run = await add_run(session_factory, await add_workflow(session_factory, steps=LAST_STEP))
    worker = Worker(
        _settings(tmp_path), session_factory, FakeContexts(FakeContext()), executor=executor
    )

    task = asyncio.create_task(worker.run())
    await asyncio.wait_for(last_step_started.wait(), TIMEOUT)
    worker.request_stop()
    await asyncio.wait_for(task, TIMEOUT)

    assert worker.stop.is_set()
    assert await _status(session_factory, run) == RunStatus.SUCCESS


async def test_stop_flag_prevents_claiming_new_runs(
    session_factory: Factory, tmp_path: Path
) -> None:
    worker = Worker(_settings(tmp_path), session_factory, FakeContexts(FakeContext()))
    worker.request_stop()
    run = await add_run(session_factory, await add_workflow(session_factory))

    await asyncio.wait_for(worker.run(), TIMEOUT)

    assert await _status(session_factory, run) == RunStatus.QUEUED


async def test_in_flight_run_is_failed_as_worker_stopped_after_the_grace_period(
    session_factory: Factory, tmp_path: Path
) -> None:
    started = asyncio.Event()

    async def hang(_: StepContext) -> StepResult:
        started.set()
        await asyncio.sleep(3600)
        return StepResult(status=StepStatus.PASSED)

    run = await add_run(session_factory, await add_workflow(session_factory))
    context = FakeContext()
    worker = Worker(
        _settings(tmp_path, worker_shutdown_grace_seconds=0.1),
        session_factory,
        FakeContexts(context),
        executor=hang,
    )

    task = asyncio.create_task(worker.run())
    await asyncio.wait_for(started.wait(), TIMEOUT)
    worker.request_stop()
    await asyncio.wait_for(task, TIMEOUT)

    assert await _status(session_factory, run) == RunStatus.FAILED
    async with session_factory() as session:
        row = await session.get(Run, run.id)
    assert row is not None and row.error == WORKER_STOPPED
    assert context.closed


async def test_worker_recovers_runs_of_dead_workers_on_start(
    session_factory: Factory, tmp_path: Path
) -> None:
    orphan = await add_run(session_factory, status=RunStatus.RUNNING, worker_id="dead-worker")
    worker = Worker(_settings(tmp_path), session_factory, FakeContexts(FakeContext()))
    worker.request_stop()

    await asyncio.wait_for(worker.run(), TIMEOUT)

    assert await _status(session_factory, orphan) == RunStatus.FAILED


class _DeadProcess:
    def __init__(self, returncode: int | None) -> None:
        self.returncode = returncode


async def test_a_dead_display_process_is_reported_once_and_closes_the_display(
    session_factory: Factory, tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    class FakeRunner:
        async def spawn(self, argv: Sequence[str]) -> _DeadProcess:
            return _DeadProcess(None)

    manager = DisplayManager(
        _settings(tmp_path), FakeRunner(), is_ready=lambda _: True, x_dir=tmp_path
    )
    await manager.start()
    worker = Worker(
        _settings(tmp_path), session_factory, FakeContexts(FakeContext()), display=manager
    )

    worker.check_display()
    assert worker.display_gate.failure is None
    manager._processes[0].returncode = 9  # type: ignore[attr-defined]
    with caplog.at_level(logging.ERROR):
        worker.check_display()
        worker.check_display()

    errors = [r for r in caplog.records if "display process exited" in r.getMessage()]
    assert len(errors) == 1
    assert (errors[0].display_process, errors[0].returncode) == ("Xvfb", 9)  # type: ignore[attr-defined]
    assert worker.display_gate.failure == REASON_DISPLAY_UNAVAILABLE
