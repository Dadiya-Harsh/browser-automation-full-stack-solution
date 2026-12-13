import logging
import zipfile
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import get_settings
from app.engine import artifacts
from app.engine.browser import session_path
from app.engine.queue import CANCELLED_BY_USER, WORKER_STOPPED, claim_next_run
from app.engine.runner import ContextFactory, RunOutcome
from app.engine.runner import execute_run as run_with
from app.engine.step_types import MASK
from app.engine.steps import StepContext, StepExecutor, StepResult
from app.models import Credential, Run, RunStep, Setting
from app.models.enums import RunStatus, StepStatus
from tests.worker_helpers import add_run, add_workflow, make_credential

Factory = async_sessionmaker[AsyncSession]
STUB_NOTE = "stub"
STATE = {"cookies": [{"name": "sid"}], "origins": []}


SECRET = "hunter2-pw"


class FakeTracing:
    def __init__(self, *, fail_stop: bool) -> None:
        self.fail_stop = fail_stop
        self.stopped_to: str | None = None

    async def start(self, **_: Any) -> None:
        return None

    async def stop(self, *, path: str) -> None:
        if self.fail_stop:
            raise RuntimeError("trace write failed")
        self.stopped_to = path
        # Like Playwright, the trace is a zip that holds what the page typed.
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(path, "w") as archive:
            archive.writestr("trace.trace", f'{{"method":"fill","value":"{SECRET}"}}')


class FakeContext:
    def __init__(self, *, fail_stop: bool = False) -> None:
        self.tracing = FakeTracing(fail_stop=fail_stop)
        self.closed = False

    async def new_page(self) -> object:
        return object()

    async def storage_state(self) -> dict[str, Any]:
        return STATE

    async def close(self) -> None:
        self.closed = True


class FakeContexts:
    def __init__(self, context: FakeContext) -> None:
        self.context = context
        self.states: list[dict[str, Any] | None] = []

    async def new_context(self, storage_state: dict[str, Any] | None = None) -> Any:
        self.states.append(storage_state)
        return self.context


async def stub_executor(_: StepContext) -> StepResult:
    return StepResult(status=StepStatus.PASSED, attempts=[{"note": STUB_NOTE}])


async def execute_run(
    factory: Factory,
    contexts: ContextFactory,
    run: Run,
    *,
    executor: StepExecutor = stub_executor,
    **kwargs: Any,
) -> RunOutcome:
    return await run_with(factory, contexts, run, executor=executor, **kwargs)


async def _claimed(factory: Factory, **workflow_args: Any) -> Run:
    workflow = await add_workflow(factory, **workflow_args)
    await add_run(factory, workflow)
    run = await claim_next_run(factory, "worker-a")
    assert run is not None
    return run


async def _reload(factory: Factory, run: Run) -> Run:
    async with factory() as session:
        row = await session.get(Run, run.id)
    assert row is not None
    return row


async def test_stub_executor_records_steps_and_marks_the_run_success(
    session_factory: Factory, tmp_path: Path
) -> None:
    run = await _claimed(session_factory, steps=3)
    context = FakeContext()

    outcome = await execute_run(session_factory, FakeContexts(context), run, artifacts_dir=tmp_path)

    assert outcome.status == RunStatus.SUCCESS
    row = await _reload(session_factory, run)
    assert row.status == RunStatus.SUCCESS
    assert row.finished_at is not None
    assert row.current_step == 3
    assert row.trace_path == context.tracing.stopped_to
    assert row.trace_path is not None
    assert row.trace_path.startswith(str(tmp_path))
    async with session_factory() as session:
        steps = (await session.scalars(select(RunStep).order_by(RunStep.step_order))).all()
    assert [s.status for s in steps] == [StepStatus.PASSED] * 3
    assert steps[0].attempts[0]["note"] == STUB_NOTE
    assert context.closed


async def test_context_is_closed_when_a_step_raises(
    session_factory: Factory, tmp_path: Path
) -> None:
    run = await _claimed(session_factory)
    context = FakeContext()

    async def boom(_: StepContext) -> StepResult:
        raise RuntimeError("page exploded")

    outcome = await execute_run(
        session_factory, FakeContexts(context), run, artifacts_dir=tmp_path, executor=boom
    )

    assert context.closed
    assert outcome.status == RunStatus.FAILED
    row = await _reload(session_factory, run)
    assert row.status == RunStatus.FAILED
    assert row.error is not None and "page exploded" in row.error
    assert row.finished_at is not None


async def test_context_is_closed_even_when_saving_the_trace_fails(
    session_factory: Factory, tmp_path: Path
) -> None:
    run = await _claimed(session_factory)
    context = FakeContext(fail_stop=True)

    await execute_run(session_factory, FakeContexts(context), run, artifacts_dir=tmp_path)

    assert context.closed
    assert (await _reload(session_factory, run)).trace_path is None


async def test_failed_step_stops_the_run(session_factory: Factory, tmp_path: Path) -> None:
    run = await _claimed(session_factory, steps=3)

    async def fail_second(ctx: StepContext) -> StepResult:
        status = StepStatus.FAILED if ctx.step.order == 2 else StepStatus.PASSED
        return StepResult(
            status=status, error="selector not found" if ctx.step.order == 2 else None
        )

    outcome = await execute_run(
        session_factory,
        FakeContexts(FakeContext()),
        run,
        artifacts_dir=tmp_path,
        executor=fail_second,
    )

    assert outcome.status == RunStatus.FAILED
    assert outcome.error == "selector not found"
    async with session_factory() as session:
        assert len((await session.scalars(select(RunStep))).all()) == 2


async def test_stop_flag_fails_the_run_as_worker_stopped_between_steps(
    session_factory: Factory, tmp_path: Path
) -> None:
    run = await _claimed(session_factory, steps=3)
    context = FakeContext()
    calls = 0

    def should_stop() -> bool:
        nonlocal calls
        calls += 1
        return calls > 1

    outcome = await execute_run(
        session_factory,
        FakeContexts(context),
        run,
        artifacts_dir=tmp_path,
        should_stop=should_stop,
    )

    assert outcome.status == RunStatus.FAILED
    assert outcome.error == WORKER_STOPPED
    assert context.closed
    assert (await _reload(session_factory, run)).error == WORKER_STOPPED


async def test_cancel_requested_during_a_step_stops_the_run_before_the_next_step(
    session_factory: Factory, tmp_path: Path
) -> None:
    run = await _claimed(session_factory, steps=3)
    context = FakeContext()

    async def cancel_after_first(ctx: StepContext) -> StepResult:
        if ctx.step.order == 1:
            async with session_factory() as session, session.begin():
                await session.execute(
                    update(Run).where(Run.id == run.id).values(status=RunStatus.CANCELLED)
                )
        return StepResult(status=StepStatus.PASSED)

    outcome = await execute_run(
        session_factory,
        FakeContexts(context),
        run,
        artifacts_dir=tmp_path,
        executor=cancel_after_first,
    )

    assert outcome.status == RunStatus.CANCELLED
    assert outcome.error == CANCELLED_BY_USER
    assert context.closed
    stored = await _reload(session_factory, run)
    assert stored.status == RunStatus.CANCELLED
    async with session_factory() as session:
        assert len((await session.scalars(select(RunStep))).all()) == 1


async def test_missing_workflow_fails_the_run_without_opening_a_context(
    session_factory: Factory, tmp_path: Path
) -> None:
    await add_run(session_factory)
    run = await claim_next_run(session_factory, "worker-a")
    assert run is not None
    contexts = FakeContexts(FakeContext())

    outcome = await execute_run(session_factory, contexts, run, artifacts_dir=tmp_path)

    assert outcome.status == RunStatus.FAILED
    assert contexts.states == []


async def test_session_is_saved_per_credential_and_reused(
    session_factory: Factory, tmp_path: Path
) -> None:
    credential = make_credential()
    run = await _claimed(session_factory, credential=credential)
    first = FakeContexts(FakeContext())

    await execute_run(session_factory, first, run, artifacts_dir=tmp_path)

    state_file = session_path(tmp_path, credential.id)
    assert state_file.is_file()
    assert first.states == [None]
    async with session_factory() as session:
        stored = await session.get(Credential, credential.id)
    assert stored is not None
    assert stored.storage_state_path == str(state_file)
    assert stored.last_used_at is not None

    second_run = await _claimed_again(session_factory, run)
    second = FakeContexts(FakeContext())
    await execute_run(session_factory, second, second_run, artifacts_dir=tmp_path)
    assert second.states == [STATE]


async def test_corrupt_saved_session_is_ignored(session_factory: Factory, tmp_path: Path) -> None:
    credential = make_credential()
    run = await _claimed(session_factory, credential=credential)
    state_file = session_path(tmp_path, credential.id)
    state_file.parent.mkdir(parents=True)
    state_file.write_text("not json")
    contexts = FakeContexts(FakeContext())

    await execute_run(session_factory, contexts, run, artifacts_dir=tmp_path)

    assert contexts.states == [None]


async def _claimed_again(factory: Factory, previous: Run) -> Run:
    async with factory() as session:
        workflow_id = (await session.get(Run, previous.id)).workflow_id  # type: ignore[union-attr]
    assert workflow_id is not None
    async with factory() as session, session.begin():
        session.add(Run(workflow_id=workflow_id, workflow_name="Demo"))
    run = await claim_next_run(factory, "worker-a")
    assert run is not None
    return run


@pytest.mark.parametrize("fail", [False, True])
async def test_session_is_not_saved_when_the_run_fails(
    session_factory: Factory, tmp_path: Path, fail: bool
) -> None:
    credential = make_credential()
    run = await _claimed(session_factory, credential=credential)

    async def executor(_: StepContext) -> StepResult:
        return StepResult(status=StepStatus.FAILED if fail else StepStatus.PASSED, error="x")

    await execute_run(
        session_factory,
        FakeContexts(FakeContext()),
        run,
        artifacts_dir=tmp_path,
        executor=executor,
    )

    assert session_path(tmp_path, credential.id).exists() is not fail


def _trace_files(root: Path) -> list[Path]:
    return list(root.rglob("*trace*"))


def _trace_text(path: str | None) -> str:
    assert path is not None
    with zipfile.ZipFile(path) as archive:
        return archive.read("trace.trace").decode()


async def _secret_executor(ctx: StepContext) -> StepResult:
    ctx.state.secrets.add(SECRET)
    return StepResult(status=StepStatus.PASSED)


async def test_trace_is_masked_before_it_is_kept(session_factory: Factory, tmp_path: Path) -> None:
    run = await _claimed(session_factory)

    await execute_run(
        session_factory,
        FakeContexts(FakeContext()),
        run,
        artifacts_dir=tmp_path,
        executor=_secret_executor,
    )

    text = _trace_text((await _reload(session_factory, run)).trace_path)
    assert SECRET not in text and MASK in text


async def test_trace_of_a_failed_run_is_masked_too(
    session_factory: Factory, tmp_path: Path
) -> None:
    run = await _claimed(session_factory)

    async def fail_after_typing(ctx: StepContext) -> StepResult:
        ctx.state.secrets.add(SECRET)
        return StepResult(status=StepStatus.FAILED, error="wrong password")

    outcome = await execute_run(
        session_factory,
        FakeContexts(FakeContext()),
        run,
        artifacts_dir=tmp_path,
        executor=fail_after_typing,
    )

    assert outcome.status == RunStatus.FAILED
    assert SECRET not in _trace_text((await _reload(session_factory, run)).trace_path)


async def test_trace_of_a_cancelled_run_is_masked_too(
    session_factory: Factory, tmp_path: Path
) -> None:
    run = await _claimed(session_factory, steps=2)

    async def type_then_cancel(ctx: StepContext) -> StepResult:
        ctx.state.secrets.add(SECRET)
        async with session_factory() as session, session.begin():
            await session.execute(
                update(Run).where(Run.id == run.id).values(status=RunStatus.CANCELLED)
            )
        return StepResult(status=StepStatus.PASSED)

    outcome = await execute_run(
        session_factory,
        FakeContexts(FakeContext()),
        run,
        artifacts_dir=tmp_path,
        executor=type_then_cancel,
    )

    assert outcome.status == RunStatus.CANCELLED
    assert SECRET not in _trace_text((await _reload(session_factory, run)).trace_path)


async def test_a_trace_that_cannot_be_masked_is_deleted_and_not_recorded(
    session_factory: Factory,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    run = await _claimed(session_factory)
    context = FakeContext()

    def broken(*_: Any) -> None:
        raise OSError("disk full")

    monkeypatch.setattr(artifacts, "redact_trace", broken)

    with caplog.at_level(logging.ERROR):
        outcome = await execute_run(
            session_factory,
            FakeContexts(context),
            run,
            artifacts_dir=tmp_path,
            executor=_secret_executor,
        )

    assert outcome.status == RunStatus.SUCCESS
    assert context.closed
    assert (await _reload(session_factory, run)).trace_path is None
    assert _trace_files(tmp_path) == []
    assert "discarding it" in caplog.text
    assert SECRET not in caplog.text


async def test_saved_limit_overrides_apply_to_the_next_run(
    session_factory: Factory, tmp_path: Path
) -> None:
    run = await _claimed(session_factory)
    async with session_factory() as session:
        session.add(Setting(key="max_ai_attempts_per_run", value=1))
        session.add(Setting(key="pruned_dom_token_budget", value=4000))
        await session.commit()
    seen: list[StepContext] = []

    async def capture(ctx: StepContext) -> StepResult:
        seen.append(ctx)
        return StepResult(status=StepStatus.PASSED)

    await execute_run(
        session_factory,
        FakeContexts(FakeContext()),
        run,
        artifacts_dir=tmp_path,
        executor=capture,
        settings=get_settings().model_copy(update={"max_ai_attempts_per_run": 5}),
    )

    assert seen
    assert seen[0].settings.max_ai_attempts_per_run == 1
    assert seen[0].settings.pruner_token_budget == 4000
    assert seen[0].state.guard.max_heals_per_run == 1


async def test_runs_use_the_given_settings_when_nothing_is_saved(
    session_factory: Factory, tmp_path: Path
) -> None:
    run = await _claimed(session_factory)
    seen: list[StepContext] = []

    async def capture(ctx: StepContext) -> StepResult:
        seen.append(ctx)
        return StepResult(status=StepStatus.PASSED)

    await execute_run(
        session_factory,
        FakeContexts(FakeContext()),
        run,
        artifacts_dir=tmp_path,
        executor=capture,
        settings=get_settings().model_copy(update={"max_ai_attempts_per_run": 5}),
    )

    assert seen[0].settings.max_ai_attempts_per_run == 5
