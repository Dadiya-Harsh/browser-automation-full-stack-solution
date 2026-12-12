import asyncio
import uuid
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import Settings, get_settings
from app.core.errors import AppError
from app.engine import guards
from app.engine.guards import GuardViolation, HealBudgetExhausted, RunGuard
from app.engine.queue import claim_next_run
from app.engine.steps import StepContext, StepResult
from app.models import Run, RunStep, Workflow, WorkflowStep
from app.models.enums import RunStatus, StepStatus
from tests.test_worker_runner import FakeContext, FakeContexts, execute_run
from tests.worker_helpers import add_run, add_workflow

Factory = async_sessionmaker[AsyncSession]
THRESHOLD = 3


class FakeClock:
    def __init__(self) -> None:
        self.now = 0.0

    def __call__(self) -> float:
        return self.now


def _guard(clock: FakeClock | None = None, **limits: Any) -> RunGuard:
    values = {"max_steps": 5, "max_run_seconds": 60.0, "max_heals_per_step": 2}
    values |= {"max_heals_per_run": 3} | limits
    return RunGuard(clock=clock or FakeClock(), **values)


def test_settings_defaults_match_the_documented_limits() -> None:
    guard = RunGuard.from_settings(get_settings())

    assert (guard.max_steps, guard.max_run_seconds) == (200, 600)
    assert (guard.max_heals_per_step, guard.max_heals_per_run) == (2, 5)
    assert get_settings().breaker_failures_in_a_row == THRESHOLD


def test_max_steps_blocks_the_step_after_the_limit() -> None:
    guard = _guard(max_steps=2)
    guard.start_step()
    guard.start_step()

    with pytest.raises(GuardViolation) as raised:
        guard.start_step()

    assert raised.value.reason == guards.REASON_MAX_STEPS


def test_max_run_time_blocks_once_the_time_is_up() -> None:
    clock = FakeClock()
    guard = _guard(clock, max_run_seconds=60)
    clock.now = 59
    guard.start_step()
    clock.now = 60

    with pytest.raises(GuardViolation) as raised:
        guard.start_step()

    assert raised.value.reason == guards.REASON_MAX_RUN_TIME


def test_heal_budget_per_step_is_enforced() -> None:
    guard, step = _guard(), uuid.uuid4()
    for _ in range(2):
        guard.check_heal(step)
        guard.record_heal(step)

    with pytest.raises(HealBudgetExhausted) as raised:
        guard.check_heal(step)

    assert raised.value.scope == guards.SCOPE_STEP
    assert raised.value.reason == guards.REASON_HEAL_BUDGET
    guard.check_heal(uuid.uuid4())


def test_heal_budget_per_run_is_enforced_across_steps() -> None:
    guard = _guard(max_heals_per_step=2, max_heals_per_run=3)
    first, second = uuid.uuid4(), uuid.uuid4()
    for step in (first, first, second):
        guard.record_heal(step)

    with pytest.raises(HealBudgetExhausted) as raised:
        guard.check_heal(second)

    assert raised.value.scope == guards.SCOPE_RUN


def test_remaining_seconds_counts_down_and_stops_at_zero() -> None:
    clock = FakeClock()
    guard = _guard(clock, max_run_seconds=60)
    clock.now = 45
    assert guard.remaining_seconds() == 15
    clock.now = 90
    assert guard.remaining_seconds() == 0


@pytest.mark.parametrize(
    ("flags", "reason"),
    [
        ({"breaker_tripped": True, "is_active": True}, guards.REASON_BREAKER),
        ({"breaker_tripped": True, "is_active": False}, guards.REASON_BREAKER),
        ({"breaker_tripped": False, "is_active": False}, guards.REASON_WORKFLOW_INACTIVE),
    ],
)
def test_ensure_runnable_blocks_a_tripped_or_disabled_workflow(
    flags: dict[str, bool], reason: str
) -> None:
    guards.ensure_runnable(Workflow(breaker_tripped=False, is_active=True))

    with pytest.raises(GuardViolation) as raised:
        guards.ensure_runnable(Workflow(**flags))

    assert raised.value.reason == reason


async def _record(factory: Factory, workflow: Workflow, step_id: uuid.UUID | None) -> bool:
    return await guards.record_run_result(
        factory, workflow.id, failed_step_id=step_id, threshold=THRESHOLD
    )


async def _state(factory: Factory, workflow: Workflow) -> tuple[Workflow, list[int]]:
    async with factory() as session:
        stored = await session.get(Workflow, workflow.id)
        steps = (
            await session.scalars(
                select(WorkflowStep)
                .where(WorkflowStep.workflow_id == workflow.id)
                .order_by(WorkflowStep.order)
            )
        ).all()
    assert stored is not None
    return stored, [s.consecutive_failures for s in steps]


async def _step_ids(factory: Factory, workflow: Workflow) -> list[uuid.UUID]:
    async with factory() as session:
        rows = await session.scalars(
            select(WorkflowStep.id)
            .where(WorkflowStep.workflow_id == workflow.id)
            .order_by(WorkflowStep.order)
        )
        return list(rows)


async def test_breaker_trips_after_n_failures_of_the_same_step(session_factory: Factory) -> None:
    workflow = await add_workflow(session_factory, steps=2)
    _, second = await _step_ids(session_factory, workflow)

    results = [await _record(session_factory, workflow, second) for _ in range(THRESHOLD)]

    assert results == [False, False, True]
    stored, counts = await _state(session_factory, workflow)
    assert (stored.breaker_tripped, stored.is_active) == (True, False)
    assert counts == [0, THRESHOLD]


async def test_breaker_counts_only_consecutive_runs_of_the_same_step(
    session_factory: Factory,
) -> None:
    workflow = await add_workflow(session_factory, steps=2)
    first, second = await _step_ids(session_factory, workflow)

    await _record(session_factory, workflow, second)
    await _record(session_factory, workflow, second)
    await _record(session_factory, workflow, first)
    await _record(session_factory, workflow, second)
    await _record(session_factory, workflow, None)

    stored, counts = await _state(session_factory, workflow)
    assert stored.breaker_tripped is False
    assert counts == [0, 0]


async def test_reset_clears_a_tripped_breaker_so_it_can_run_again(
    session_factory: Factory,
) -> None:
    from app.services import workflows as workflow_service

    workflow = await add_workflow(session_factory, steps=1)
    (step_id,) = await _step_ids(session_factory, workflow)
    for _ in range(THRESHOLD):
        await _record(session_factory, workflow, step_id)
    async with session_factory() as session:
        with pytest.raises(AppError):
            await workflow_service.queue_run(session, workflow.id, _run_request())
        await workflow_service.reset_breaker(session, workflow.id)
        response = await workflow_service.queue_run(session, workflow.id, _run_request())

    assert response.status == RunStatus.QUEUED
    stored, counts = await _state(session_factory, workflow)
    assert (stored.breaker_tripped, stored.is_active, counts) == (False, True, [0])


def _run_request() -> Any:
    from app.schemas.workflows import WorkflowRunRequest

    return WorkflowRunRequest()


async def _claimed(factory: Factory, workflow: Workflow) -> Run:
    await add_run(factory, workflow)
    run = await claim_next_run(factory, "worker-a")
    assert run is not None
    return run


async def _failing(_: StepContext) -> StepResult:
    return StepResult(status=StepStatus.FAILED, error="boom")


async def test_runner_trips_the_breaker_after_n_failed_runs_and_blocks_the_next(
    session_factory: Factory, tmp_path: Path
) -> None:
    workflow = await add_workflow(session_factory, steps=1)
    for _ in range(THRESHOLD):
        run = await _claimed(session_factory, workflow)
        await execute_run(
            session_factory,
            FakeContexts(FakeContext()),
            run,
            artifacts_dir=tmp_path,
            executor=_failing,
            settings=_settings(),
        )
    stored, _ = await _state(session_factory, workflow)
    assert stored.breaker_tripped is True

    blocked_run = await _claimed(session_factory, workflow)
    contexts = FakeContexts(FakeContext())
    outcome = await execute_run(
        session_factory, contexts, blocked_run, artifacts_dir=tmp_path, settings=_settings()
    )

    assert outcome.error == guards.REASON_BREAKER
    assert contexts.states == []


async def test_runner_fails_the_run_when_the_step_limit_is_hit(
    session_factory: Factory, tmp_path: Path
) -> None:
    workflow = await add_workflow(session_factory, steps=3)
    run = await _claimed(session_factory, workflow)

    outcome = await execute_run(
        session_factory,
        FakeContexts(FakeContext()),
        run,
        artifacts_dir=tmp_path,
        settings=_settings(max_steps_per_run=2),
    )

    assert (outcome.status, outcome.error) == (RunStatus.FAILED, guards.REASON_MAX_STEPS)
    _, counts = await _state(session_factory, workflow)
    assert counts == [0, 0, 0]


async def test_runner_reports_heal_budget_exhausted_as_the_failure_reason(
    session_factory: Factory, tmp_path: Path
) -> None:
    workflow = await add_workflow(session_factory, steps=1)
    run = await _claimed(session_factory, workflow)

    async def exhausted(ctx: StepContext) -> StepResult:
        raise HealBudgetExhausted(guards.SCOPE_STEP, ctx.step.id)

    outcome = await execute_run(
        session_factory,
        FakeContexts(FakeContext()),
        run,
        artifacts_dir=tmp_path,
        executor=exhausted,
        settings=_settings(),
    )

    assert (outcome.status, outcome.error) == (RunStatus.FAILED, guards.REASON_HEAL_BUDGET)
    _, counts = await _state(session_factory, workflow)
    assert counts == [1]
    rows = await _run_steps(session_factory, run)
    assert [(r.step_order, r.status, r.error) for r in rows] == [
        (1, StepStatus.FAILED, guards.REASON_HEAL_BUDGET)
    ]


async def _run_steps(factory: Factory, run: Run) -> list[RunStep]:
    async with factory() as session:
        rows = await session.scalars(
            select(RunStep).where(RunStep.run_id == run.id).order_by(RunStep.step_order)
        )
        return list(rows)


async def test_runner_cuts_a_slow_step_off_at_the_run_deadline(
    session_factory: Factory, tmp_path: Path
) -> None:
    workflow = await add_workflow(session_factory, steps=2)
    run = await _claimed(session_factory, workflow)

    async def never_finishes(_: StepContext) -> StepResult:
        await asyncio.sleep(3600)
        return StepResult(status=StepStatus.SUCCESS)

    outcome = await execute_run(
        session_factory,
        FakeContexts(FakeContext()),
        run,
        artifacts_dir=tmp_path,
        executor=never_finishes,
        settings=_settings(max_run_minutes=0.01),
    )

    assert (outcome.status, outcome.error) == (RunStatus.FAILED, guards.REASON_MAX_RUN_TIME)
    rows = await _run_steps(session_factory, run)
    assert [(r.step_order, r.status, r.error) for r in rows] == [
        (1, StepStatus.FAILED, guards.REASON_MAX_RUN_TIME)
    ]
    _, counts = await _state(session_factory, workflow)
    assert counts == [0, 0]


def _settings(**overrides: Any) -> Settings:
    # Takeover is off: these cover the failure path; pausing is in test_takeover_runner.
    return get_settings().model_copy(
        update={"breaker_failures_in_a_row": THRESHOLD, "takeover_enabled": False, **overrides}
    )


def test_takeover_guard_times_out_an_unanswered_pause() -> None:
    clock = FakeClock()
    guard = guards.TakeoverGuard(timeout_seconds=900, clock=clock)

    clock.now = 899
    guard.check()
    clock.now = 900
    with pytest.raises(GuardViolation) as raised:
        guard.check()

    assert raised.value.reason == guards.REASON_TAKEOVER_TIMEOUT


def test_takeover_guard_restart_gives_a_fresh_window() -> None:
    clock = FakeClock()
    guard = guards.TakeoverGuard(timeout_seconds=900, clock=clock)
    clock.now = 800

    guard.restart()
    clock.now = 1600
    guard.check()

    assert guard.elapsed_seconds() == 800


def test_takeover_guard_default_is_fifteen_minutes() -> None:
    assert guards.TakeoverGuard.from_settings(get_settings()).timeout_seconds == 900


def test_pause_time_does_not_count_toward_the_run_time_limit() -> None:
    clock = FakeClock()
    guard = _guard(clock, max_run_seconds=60.0)

    clock.now = 50
    guard.credit_pause(40)
    clock.now = 70

    assert guard.remaining_seconds() == 30
    guard.start_step()
