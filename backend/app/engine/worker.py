"""Worker process: claims queued runs, executes them in a shared Chromium, reports liveness.

Entrypoint: `python -m app.engine.worker`.
"""

import asyncio
import contextlib
import logging
import signal
import socket
import uuid

from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import Settings, get_settings
from app.core.logging import configure_logging
from app.db import create_engine
from app.engine import queue, runner
from app.engine.browser import BrowserPool
from app.engine.display import REASON_DISPLAY_UNAVAILABLE, DisplayGate, DisplayManager
from app.engine.scheduler import ScheduleSync
from app.engine.steps import StepExecutor, execute_step
from app.models import Run

logger = logging.getLogger(__name__)


def new_worker_id() -> str:
    # The suffix keeps a restarted container from inheriting its predecessor's heartbeat row.
    return f"{socket.gethostname()}-{uuid.uuid4().hex[:8]}"


class Worker:
    def __init__(
        self,
        settings: Settings,
        factory: async_sessionmaker[AsyncSession],
        contexts: runner.ContextFactory,
        *,
        worker_id: str | None = None,
        executor: StepExecutor = execute_step,
        display: DisplayManager | None = None,
    ) -> None:
        self.settings = settings
        self.factory = factory
        self.contexts = contexts
        self.worker_id = worker_id or new_worker_id()
        self.executor = executor
        self.stop = asyncio.Event()
        self._runs: set[asyncio.Task[object]] = set()
        self.display = display
        self.display_gate = DisplayGate(display.restart_read_write if display is not None else None)
        self._reported_dead: set[int] = set()

    def request_stop(self) -> None:
        """Stop claiming new runs; runs already in flight finish or are failed at shutdown."""
        logger.info("shutdown requested", extra={"worker_id": self.worker_id})
        self.stop.set()

    async def _sleep_or_stop(self, seconds: float) -> None:
        with contextlib.suppress(TimeoutError):
            await asyncio.wait_for(self.stop.wait(), timeout=seconds)

    def check_display(self) -> None:
        """Nothing restarts Xvfb, x11vnc or websockify, so a dead one is reported and the display
        is closed to new runs: a run paused on it would be one nobody can reach."""
        if self.display is None:
            return
        for dead in self.display.dead_processes():
            if dead.index in self._reported_dead:
                continue
            self._reported_dead.add(dead.index)
            logger.error(
                "display process exited, live takeover is unavailable",
                extra={"display_process": dead.name, "returncode": dead.returncode},
            )
            self.display_gate.mark_failed(REASON_DISPLAY_UNAVAILABLE)

    async def _heartbeat_loop(self) -> None:
        while not self.stop.is_set():
            self.check_display()
            try:
                await queue.upsert_heartbeat(self.factory, self.worker_id)
                await queue.recover_stale_runs(
                    self.factory, self.settings.worker_stale_after_seconds
                )
            except SQLAlchemyError:
                # A database blip must not kill the worker; the next tick retries.
                logger.error("heartbeat failed", exc_info=True)
            await self._sleep_or_stop(self.settings.worker_heartbeat_interval_seconds)

    async def _execute(self, run_id: uuid.UUID) -> None:
        async with self.factory() as session:
            run = await session.get(Run, run_id)
        if run is None:
            return
        await runner.execute_run(
            self.factory,
            self.contexts,
            run,
            artifacts_dir=self.settings.artifacts_dir,
            should_stop=self.stop.is_set,
            executor=self.executor,
            settings=self.settings,
            display_gate=self.display_gate,
        )

    def _spawn(self, run_id: uuid.UUID) -> None:
        task = asyncio.create_task(self._execute(run_id), name=f"run-{run_id}")
        self._runs.add(task)
        task.add_done_callback(self._run_done)

    def _run_done(self, task: asyncio.Task[object]) -> None:
        self._runs.discard(task)
        if not task.cancelled() and task.exception() is not None:
            logger.error("run task failed", exc_info=task.exception())

    async def claim_loop(self) -> None:
        while not self.stop.is_set():
            if len(self._runs) >= self.settings.worker_concurrency:
                await self._sleep_or_stop(self.settings.worker_poll_interval_seconds)
                continue
            try:
                claimed = await queue.claim_next_run(self.factory, self.worker_id)
            except SQLAlchemyError:
                logger.error("claim failed", exc_info=True)
                claimed = None
            if claimed is None:
                await self._sleep_or_stop(self.settings.worker_poll_interval_seconds)
                continue
            logger.info("run claimed", extra={"run_id": str(claimed.id)})
            self._spawn(claimed.id)

    async def drain(self) -> None:
        """Wait for in-flight runs; past the grace period cancel them, which fails them cleanly."""
        if not self._runs:
            return
        _, pending = await asyncio.wait(
            self._runs, timeout=self.settings.worker_shutdown_grace_seconds
        )
        for task in pending:
            task.cancel()
        await asyncio.gather(*pending, return_exceptions=True)

    async def run(self) -> None:
        schedules = ScheduleSync(self.factory)
        await queue.upsert_heartbeat(self.factory, self.worker_id)
        await queue.recover_stale_runs(self.factory, self.settings.worker_stale_after_seconds)
        await schedules.sync()
        schedules.start(self.settings.schedule_resync_interval_seconds)
        heartbeat = asyncio.create_task(self._heartbeat_loop(), name="heartbeat")
        logger.info("worker started", extra={"worker_id": self.worker_id})
        try:
            await self.claim_loop()
        finally:
            schedules.shutdown()
            await self.drain()
            heartbeat.cancel()
            await asyncio.gather(heartbeat, return_exceptions=True)
            logger.info("worker stopped", extra={"worker_id": self.worker_id})


async def main() -> None:
    settings = get_settings()
    configure_logging(settings.log_level)
    engine = create_engine(settings)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    display = DisplayManager(settings) if settings.takeover_enabled else None
    try:
        if display is not None:
            await display.start()
        async with BrowserPool(settings=settings) as pool:
            worker = Worker(settings, factory, pool, display=display)
            loop = asyncio.get_running_loop()
            for sig in (signal.SIGINT, signal.SIGTERM):
                loop.add_signal_handler(sig, worker.request_stop)
            await worker.run()
    finally:
        if display is not None:
            await display.stop()
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
