"""Fixtures-as-functions for engine tests that drive the real mock portal container."""

import os
import zipfile
from collections.abc import Awaitable, Callable
from pathlib import Path

import httpx
from cryptography.fernet import Fernet
from pydantic import SecretStr
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import Settings, get_settings
from app.engine.browser import BrowserPool
from app.engine.queue import claim_next_run
from app.engine.runner import RunOutcome, execute_run
from app.engine.step_types import StepContext, StepResult
from app.engine.steps import execute_step
from app.models import Run, RunStep, Workflow, WorkflowStep
from app.schemas.workflows import StepInput
from app.services.seed_demo import WORKFLOW_NAME, demo_steps
from tests.worker_helpers import add_run

Factory = async_sessionmaker[AsyncSession]
PORTAL_URL = os.environ.get("PORTAL_URL", "http://mock-portal")
LOGIN_STEP_COUNT = 6
FAST_TIMEOUT_MS = 1500
# The real portal container reads its login from the same env, so the seeded credential matches.
# Used here to prove the password never shows up in logs, traces or stored rows.
PORTAL_PASSWORD = get_settings().portal_password.get_secret_value()


def portal_settings(artifacts_dir: Path) -> Settings:
    """Own Fernet key and no AI keys, so real environment values can't change a result."""
    return get_settings().model_copy(
        update={
            "fernet_key": SecretStr(Fernet.generate_key().decode()),
            "groq_api_key": SecretStr(""),
            "gemini_api_key": SecretStr(""),
            "artifacts_dir": artifacts_dir,
            # The test container has no display, so runs stay headless even for a headed workflow.
            "takeover_enabled": False,
        }
    )


def require_portal() -> None:
    try:
        httpx.get(PORTAL_URL, timeout=5).raise_for_status()
    except httpx.HTTPError as exc:
        raise AssertionError(
            f"mock portal not reachable at {PORTAL_URL}; start it with "
            "`docker compose up -d mock-portal` (set PORTAL_URL to override)"
        ) from exc


async def seeded_workflow(factory: Factory) -> Workflow:
    async with factory() as session:
        workflow = await session.scalar(select(Workflow).where(Workflow.name == WORKFLOW_NAME))
    assert workflow is not None
    return workflow


async def add_login_workflow(
    factory: Factory, extra: list[StepInput], *, login_steps: int = LOGIN_STEP_COUNT
) -> Workflow:
    """A workflow with the first `login_steps` seeded steps followed by `extra` steps."""
    seeded = await seeded_workflow(factory)
    steps = demo_steps()[:login_steps] + extra
    async with factory() as session, session.begin():
        workflow = Workflow(
            name="Custom",
            start_url=seeded.start_url,
            credential_id=seeded.credential_id,
            profile_id=seeded.profile_id,
        )
        session.add(workflow)
        await session.flush()
        session.add_all(
            WorkflowStep(workflow_id=workflow.id, **step.model_dump(exclude={"id"}))
            for step in steps
        )
    return workflow


async def set_start_url(factory: Factory, workflow: Workflow, url: str) -> None:
    async with factory() as session, session.begin():
        await session.execute(
            update(Workflow).where(Workflow.id == workflow.id).values(start_url=url)
        )


async def set_timeouts(
    factory: Factory, workflow: Workflow, timeout_ms: int = FAST_TIMEOUT_MS
) -> None:
    async with factory() as session, session.begin():
        await session.execute(
            update(WorkflowStep)
            .where(WorkflowStep.workflow_id == workflow.id)
            .values(timeout_ms=timeout_ms)
        )


async def claimed_run(factory: Factory, workflow: Workflow) -> Run:
    await add_run(factory, workflow)
    run = await claim_next_run(factory, "test-worker")
    assert run is not None
    return run


async def run_workflow(
    factory: Factory,
    pool: BrowserPool,
    settings: Settings,
    workflow: Workflow,
    executor: Callable[[StepContext], Awaitable[StepResult]] = execute_step,
) -> tuple[RunOutcome, Run]:
    run = await claimed_run(factory, workflow)
    outcome = await execute_run(
        factory,
        pool,
        run,
        artifacts_dir=settings.artifacts_dir,
        settings=settings,
        executor=executor,
    )
    return outcome, run


async def run_steps_of(factory: Factory, run: Run) -> list[RunStep]:
    async with factory() as session:
        rows = await session.scalars(
            select(RunStep).where(RunStep.run_id == run.id).order_by(RunStep.step_order)
        )
        return list(rows.all())


def file_size(path: str | None) -> int:
    assert path is not None
    return Path(path).stat().st_size


def read_text(path: str | None) -> str:
    assert path is not None
    return Path(path).read_text(encoding="utf-8")


def row_for(rows: list[RunStep], order: int) -> RunStep:
    return next(row for row in rows if row.step_order == order)


def trace_entries(path: str | None) -> dict[str, bytes]:
    """Every entry of a trace zip, which must open as a valid zip."""
    assert path is not None
    with zipfile.ZipFile(path) as archive:
        assert archive.testzip() is None
        return {info.filename: archive.read(info) for info in archive.infolist()}


def assert_trace_clean(path: str | None, secrets: list[str]) -> None:
    entries = trace_entries(path)
    assert "trace.trace" in entries
    for name, data in entries.items():
        for secret in secrets:
            assert secret.encode() not in data, f"{name} still holds {secret!r}"


async def stored_run(factory: Factory, run: Run) -> Run:
    async with factory() as session:
        row = await session.get(Run, run.id)
    assert row is not None
    return row
