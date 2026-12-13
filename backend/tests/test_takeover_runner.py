import asyncio
import uuid
from pathlib import Path
from typing import Any

import pytest
from playwright.async_api import Error as PlaywrightError
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import Settings, get_settings
from app.engine import guards, takeover
from app.engine.display import DisplayGate, DisplayLease
from app.engine.queue import CANCELLED_BY_USER, claim_next_run
from app.engine.runner import RunOutcome, _close_then_release
from app.engine.steps import StepContext, StepResult
from app.models import Run, RunStep, Workflow
from app.models.enums import RunStatus, StepStatus
from app.schemas.runs import ResumeRequest
from app.services import runs as run_service
from app.services import takeover as takeover_service
from tests.test_worker_runner import STATE, FakeContext, execute_run
from tests.worker_helpers import add_run, add_workflow

Factory = async_sessionmaker[AsyncSession]
POLL = 0.01
NEW_SELECTOR = "#fixed"


class FakePage:
    def __init__(self, url: str = "http://portal.test/form") -> None:
        self.url = url
        self.visited: list[str] = []

    async def goto(self, url: str, **_: Any) -> None:
        self.visited.append(url)
        self.url = url


class HeadedContext(FakeContext):
    def __init__(self, page: FakePage) -> None:
        super().__init__()
        self.page = page
        self.close_calls = 0

    async def close(self) -> None:
        self.close_calls += 1
        await super().close()

    async def new_page(self) -> Any:
        return self.page


class Contexts:
    """Hands out a context per call and remembers how each one was opened."""

    def __init__(self) -> None:
        self.opened: list[tuple[HeadedContext, dict[str, Any] | None, bool]] = []
        self.most_headed_open = 0

    async def new_context(
        self, storage_state: dict[str, Any] | None = None, *, headed: bool = False
    ) -> Any:
        context = HeadedContext(FakePage())
        self.opened.append((context, storage_state, headed))
        open_headed = sum(1 for c, _, h in self.opened if h and not c.closed)
        self.most_headed_open = max(self.most_headed_open, open_headed)
        return context


def _settings(**overrides: Any) -> Settings:
    update = {"takeover_poll_interval_seconds": POLL, "breaker_failures_in_a_row": 3} | overrides
    return get_settings().model_copy(update=update)


async def _claimed(
    factory: Factory,
    *,
    headed: bool = False,
    run_headed: bool | None = None,
    steps: int = 2,
) -> Run:
    workflow = await add_workflow(factory, steps=steps)
    if headed:
        async with factory() as session, session.begin():
            stored = await session.get(Workflow, workflow.id)
            assert stored is not None
            stored.headed = True
    await add_run(factory, workflow, headed=run_headed)
    run = await claim_next_run(factory, "worker-a")
    assert run is not None
    return run


async def _run(factory: Factory, run: Run) -> Run:
    async with factory() as session:
        stored = await session.get(Run, run.id)
    assert stored is not None
    return stored


async def _steps(factory: Factory, run: Run) -> list[RunStep]:
    async with factory() as session:
        return list(
            (
                await session.scalars(
                    select(RunStep).where(RunStep.run_id == run.id).order_by(RunStep.step_order)
                )
            ).all()
        )


async def _wait_for_status(factory: Factory, run: Run, status: RunStatus) -> Run:
    for _ in range(500):
        stored = await _run(factory, run)
        if stored.status == status:
            return stored
        await asyncio.sleep(POLL)
    raise AssertionError(f"run never became {status}")


class StuckOnce:
    """Step 1 runs out of heal budget until `fixed`; every other step passes."""

    def __init__(self, *, fixed_selector: str | None = None) -> None:
        self.fixed_selector = fixed_selector
        self.calls: list[tuple[int, str | None]] = []

    async def __call__(self, ctx: StepContext) -> StepResult:
        self.calls.append((ctx.step.order, ctx.step.selector))
        if ctx.step.order == 1 and ctx.step.selector != self.fixed_selector:
            raise guards.HealBudgetExhausted(guards.SCOPE_STEP, ctx.step.id)
        return StepResult(status=StepStatus.PASSED)


async def _resume(factory: Factory, run: Run, **body: Any) -> None:
    async with factory() as session:
        await takeover_service.resume_run(session, run.id, ResumeRequest(**body))


async def test_exhausted_budget_pauses_the_run_with_a_reason_and_keeps_the_failed_step(
    session_factory: Factory, tmp_path: Path
) -> None:
    run = await _claimed(session_factory)
    executor = StuckOnce()
    task = asyncio.create_task(
        execute_run(
            session_factory,
            Contexts(),
            run,
            artifacts_dir=tmp_path,
            executor=executor,
            settings=_settings(),
        )
    )

    paused = await _wait_for_status(session_factory, run, RunStatus.PAUSED)
    rows = await _steps(session_factory, run)
    await _resume(session_factory, run, mark_step_done=True)
    outcome = await task

    assert "Step 1" in (paused.pause_reason or "")
    assert [(r.step_order, r.status) for r in rows] == [(1, StepStatus.FAILED)]
    assert outcome.status == RunStatus.SUCCESS


async def test_resume_with_step_done_continues_with_the_next_step(
    session_factory: Factory, tmp_path: Path
) -> None:
    run = await _claimed(session_factory)
    executor = StuckOnce()
    task = asyncio.create_task(
        execute_run(
            session_factory,
            Contexts(),
            run,
            artifacts_dir=tmp_path,
            executor=executor,
            settings=_settings(),
        )
    )
    await _wait_for_status(session_factory, run, RunStatus.PAUSED)

    await _resume(session_factory, run, mark_step_done=True)
    outcome = await task

    stored = await _run(session_factory, run)
    rows = await _steps(session_factory, run)
    assert outcome.status == RunStatus.SUCCESS
    assert [c[0] for c in executor.calls] == [1, 2]
    assert [(r.step_order, r.status) for r in rows] == [
        (1, StepStatus.PASSED),
        (2, StepStatus.PASSED),
    ]
    assert (stored.status, stored.pause_reason, stored.takeover_active) == (
        RunStatus.SUCCESS,
        None,
        False,
    )


async def test_resume_with_a_new_selector_retries_the_step_with_it(
    session_factory: Factory, tmp_path: Path
) -> None:
    run = await _claimed(session_factory)
    executor = StuckOnce(fixed_selector=NEW_SELECTOR)
    task = asyncio.create_task(
        execute_run(
            session_factory,
            Contexts(),
            run,
            artifacts_dir=tmp_path,
            executor=executor,
            settings=_settings(),
        )
    )
    await _wait_for_status(session_factory, run, RunStatus.PAUSED)

    await _resume(session_factory, run, mark_step_done=False, new_selector=NEW_SELECTOR)
    outcome = await task

    assert outcome.status == RunStatus.SUCCESS
    assert executor.calls == [(1, "#go"), (1, NEW_SELECTOR), (2, "#go")]
    rows = await _steps(session_factory, run)
    assert [(r.step_order, r.status) for r in rows] == [
        (1, StepStatus.PASSED),
        (2, StepStatus.PASSED),
    ]


async def test_a_human_resolved_step_does_not_count_for_the_breaker(
    session_factory: Factory, tmp_path: Path
) -> None:
    run = await _claimed(session_factory)
    task = asyncio.create_task(
        execute_run(
            session_factory,
            Contexts(),
            run,
            artifacts_dir=tmp_path,
            executor=StuckOnce(),
            settings=_settings(),
        )
    )
    await _wait_for_status(session_factory, run, RunStatus.PAUSED)
    await _resume(session_factory, run, mark_step_done=True)

    outcome = await task

    assert outcome.failed_step_id is None
    async with session_factory() as session:
        workflow = await session.get(Workflow, run.workflow_id)
    assert workflow is not None
    assert workflow.breaker_tripped is False


async def test_cancelling_a_paused_run_stops_it_and_closes_the_browser(
    session_factory: Factory, tmp_path: Path
) -> None:
    run = await _claimed(session_factory)
    contexts = Contexts()
    task = asyncio.create_task(
        execute_run(
            session_factory,
            contexts,
            run,
            artifacts_dir=tmp_path,
            executor=StuckOnce(),
            settings=_settings(),
        )
    )
    await _wait_for_status(session_factory, run, RunStatus.PAUSED)

    async with session_factory() as session:
        await run_service.cancel_run(session, run.id)
    outcome = await task

    stored = await _run(session_factory, run)
    assert (outcome.status, outcome.error) == (RunStatus.CANCELLED, CANCELLED_BY_USER)
    assert stored.status == RunStatus.CANCELLED
    assert all(context.closed for context, _, _ in contexts.opened)


async def test_an_unanswered_pause_times_out_and_blames_the_step(
    session_factory: Factory, tmp_path: Path
) -> None:
    run = await _claimed(session_factory)

    outcome = await execute_run(
        session_factory,
        Contexts(),
        run,
        artifacts_dir=tmp_path,
        executor=StuckOnce(),
        settings=_settings(takeover_timeout_minutes=0.0005),
    )

    stored = await _run(session_factory, run)
    assert (outcome.status, outcome.error) == (RunStatus.FAILED, guards.REASON_TAKEOVER_TIMEOUT)
    assert outcome.failed_step_id is not None
    assert (stored.status, stored.error, stored.pause_reason) == (
        RunStatus.FAILED,
        guards.REASON_TAKEOVER_TIMEOUT,
        None,
    )


async def test_starting_a_takeover_gives_a_fresh_timeout_window(
    session_factory: Factory, tmp_path: Path
) -> None:
    run = await _claimed(session_factory)
    task = asyncio.create_task(
        execute_run(
            session_factory,
            Contexts(),
            run,
            artifacts_dir=tmp_path,
            executor=StuckOnce(),
            settings=_settings(takeover_timeout_minutes=0.05),
        )
    )
    await _wait_for_status(session_factory, run, RunStatus.PAUSED)
    async with session_factory() as session:
        await takeover_service.start_takeover(session, run.id)
    await asyncio.sleep(0.2)

    still_paused = await _run(session_factory, run)
    await _resume(session_factory, run, mark_step_done=True)
    outcome = await task

    assert (still_paused.status, still_paused.takeover_active) == (RunStatus.PAUSED, True)
    assert outcome.status == RunStatus.SUCCESS


async def test_with_takeover_off_an_exhausted_budget_fails_the_run(
    session_factory: Factory, tmp_path: Path
) -> None:
    run = await _claimed(session_factory)

    outcome = await execute_run(
        session_factory,
        Contexts(),
        run,
        artifacts_dir=tmp_path,
        executor=StuckOnce(),
        settings=_settings(takeover_enabled=False),
    )

    assert (outcome.status, outcome.error) == (RunStatus.FAILED, guards.REASON_HEAL_BUDGET)


async def test_a_step_the_ai_found_no_match_for_pauses_too(
    session_factory: Factory, tmp_path: Path
) -> None:
    run = await _claimed(session_factory, steps=1)

    async def gave_up(_: StepContext) -> StepResult:
        return StepResult(
            status=StepStatus.FAILED, error="heal_no_match: nothing fits", needs_human=True
        )

    task = asyncio.create_task(
        execute_run(
            session_factory,
            Contexts(),
            run,
            artifacts_dir=tmp_path,
            executor=gave_up,
            settings=_settings(),
        )
    )
    paused = await _wait_for_status(session_factory, run, RunStatus.PAUSED)
    async with session_factory() as session:
        await run_service.cancel_run(session, run.id)
    outcome: RunOutcome = await task

    assert "heal_no_match" in (paused.pause_reason or "")
    assert outcome.status == RunStatus.CANCELLED


async def test_a_plain_step_failure_does_not_pause(
    session_factory: Factory, tmp_path: Path
) -> None:
    run = await _claimed(session_factory, steps=1)

    async def failing(_: StepContext) -> StepResult:
        return StepResult(status=StepStatus.FAILED, error="assert_text mismatch")

    outcome = await execute_run(
        session_factory,
        Contexts(),
        run,
        artifacts_dir=tmp_path,
        executor=failing,
        settings=_settings(),
    )

    assert outcome.status == RunStatus.FAILED


async def test_a_headless_run_relaunches_headed_with_url_and_session_when_it_pauses(
    session_factory: Factory, tmp_path: Path
) -> None:
    run = await _claimed(session_factory)
    contexts = Contexts()
    task = asyncio.create_task(
        execute_run(
            session_factory,
            contexts,
            run,
            artifacts_dir=tmp_path,
            executor=StuckOnce(),
            settings=_settings(),
        )
    )
    await _wait_for_status(session_factory, run, RunStatus.PAUSED)
    await _resume(session_factory, run, mark_step_done=True)
    await task

    (first, _, first_headed), (second, state, second_headed) = contexts.opened
    assert (first_headed, second_headed) == (False, True)
    assert state == STATE
    assert second.page.visited == ["http://portal.test/form"]
    assert first.closed and second.closed


async def test_a_headed_workflow_opens_headed_and_does_not_relaunch(
    session_factory: Factory, tmp_path: Path
) -> None:
    run = await _claimed(session_factory, headed=True)
    contexts = Contexts()
    task = asyncio.create_task(
        execute_run(
            session_factory,
            contexts,
            run,
            artifacts_dir=tmp_path,
            executor=StuckOnce(),
            settings=_settings(),
        )
    )
    await _wait_for_status(session_factory, run, RunStatus.PAUSED)
    await _resume(session_factory, run, mark_step_done=True)
    await task

    assert [headed for _, _, headed in contexts.opened] == [True]


async def test_a_run_asked_to_be_headed_opens_headed_on_a_headless_workflow(
    session_factory: Factory, tmp_path: Path
) -> None:
    run = await _claimed(session_factory, run_headed=True)
    contexts, gate, gated = Contexts(), DisplayGate(), Gated()

    task = gated.start(session_factory, contexts, gate, run, tmp_path)
    await asyncio.wait_for(gated.started.setdefault(run.id, asyncio.Event()).wait(), 5)
    held_while_running = gate.is_held()
    gated.release.setdefault(run.id, asyncio.Event()).set()
    outcome = await task

    assert held_while_running
    assert outcome.status == RunStatus.SUCCESS
    assert [headed for _, _, headed in contexts.opened] == [True]
    assert not gate.is_held()


@pytest.mark.parametrize("run_headed", [None, False])
async def test_a_run_without_a_headed_request_follows_its_workflow(
    session_factory: Factory, tmp_path: Path, run_headed: bool | None
) -> None:
    headless = await _claimed(session_factory, run_headed=run_headed)
    headed = await _claimed(session_factory, headed=True, run_headed=run_headed)
    contexts, gate, gated = Contexts(), DisplayGate(), Gated()

    task = gated.start(session_factory, contexts, gate, headless, tmp_path)
    await asyncio.wait_for(gated.started.setdefault(headless.id, asyncio.Event()).wait(), 5)
    headless_held = gate.is_held()
    gated.release.setdefault(headless.id, asyncio.Event()).set()
    await task
    task = gated.start(session_factory, contexts, gate, headed, tmp_path)
    await asyncio.wait_for(gated.started.setdefault(headed.id, asyncio.Event()).wait(), 5)
    headed_held = gate.is_held()
    gated.release.setdefault(headed.id, asyncio.Event()).set()
    await task

    assert (headless_held, headed_held) == (False, True)
    assert [headed for _, _, headed in contexts.opened] == [False, True]


async def test_two_runs_asked_to_be_headed_never_hold_the_display_together(
    session_factory: Factory, tmp_path: Path
) -> None:
    first = await _claimed(session_factory, run_headed=True)
    second = await _claimed(session_factory, run_headed=True)
    contexts, gate, gated = Contexts(), DisplayGate(), Gated()

    task_a = gated.start(session_factory, contexts, gate, first, tmp_path)
    await asyncio.wait_for(gated.started.setdefault(first.id, asyncio.Event()).wait(), 5)
    task_b = gated.start(session_factory, contexts, gate, second, tmp_path)
    await _settle()
    waiting = len(contexts.opened)
    gated.release.setdefault(first.id, asyncio.Event()).set()
    gated.release.setdefault(second.id, asyncio.Event()).set()
    outcomes = [await task_a, await task_b]

    assert waiting == 1
    assert [o.status for o in outcomes] == [RunStatus.SUCCESS, RunStatus.SUCCESS]
    assert contexts.most_headed_open == 1


async def test_a_failed_headed_relaunch_fails_the_run_with_the_original_reason(
    session_factory: Factory, tmp_path: Path
) -> None:
    run = await _claimed(session_factory)

    class Broken(Contexts):
        async def new_context(
            self, storage_state: dict[str, Any] | None = None, *, headed: bool = False
        ) -> Any:
            if headed:
                raise PlaywrightError("no display")
            return await super().new_context(storage_state, headed=headed)

    outcome = await execute_run(
        session_factory,
        Broken(),
        run,
        artifacts_dir=tmp_path,
        executor=StuckOnce(),
        settings=_settings(),
    )

    assert (outcome.status, outcome.error) == (RunStatus.FAILED, guards.REASON_HEAL_BUDGET)


async def test_a_failed_headed_relaunch_closes_the_old_context_once_and_keeps_its_trace(
    session_factory: Factory, tmp_path: Path
) -> None:
    run = await _claimed(session_factory)

    class Broken(Contexts):
        async def new_context(
            self, storage_state: dict[str, Any] | None = None, *, headed: bool = False
        ) -> Any:
            if headed:
                raise PlaywrightError("no display")
            return await super().new_context(storage_state, headed=headed)

    contexts = Broken()
    outcome = await execute_run(
        session_factory,
        contexts,
        run,
        artifacts_dir=tmp_path,
        executor=StuckOnce(),
        settings=_settings(),
    )

    (old, _, _) = contexts.opened[0]
    assert old.close_calls == 1
    assert outcome.trace is not None
    assert outcome.error == guards.REASON_HEAL_BUDGET


async def test_a_failed_headed_relaunch_frees_the_display_for_other_runs(
    session_factory: Factory, tmp_path: Path
) -> None:
    gate = DisplayGate()
    run = await _claimed(session_factory)
    held_when_closed: list[bool] = []

    class Broken(Contexts):
        async def new_context(
            self, storage_state: dict[str, Any] | None = None, *, headed: bool = False
        ) -> Any:
            if headed:
                raise PlaywrightError("no display")
            context = await super().new_context(storage_state, headed=headed)
            real_close = context.close

            async def close() -> None:  # the run closes its context while it is still ending
                held_when_closed.append(gate.is_held())
                await real_close()

            context.close = close
            return context

    outcome = await execute_run(
        session_factory,
        Broken(),
        run,
        artifacts_dir=tmp_path,
        executor=StuckOnce(),
        settings=_settings(),
        display_gate=gate,
    )

    assert outcome.error == guards.REASON_HEAL_BUDGET
    assert held_when_closed == [False]
    assert await gate.acquire(_never, POLL) is None


async def test_a_half_built_headed_context_is_closed_when_the_relaunch_fails(
    session_factory: Factory, tmp_path: Path
) -> None:
    run = await _claimed(session_factory)

    class BadPage(Contexts):
        async def new_context(
            self, storage_state: dict[str, Any] | None = None, *, headed: bool = False
        ) -> Any:
            context = await super().new_context(storage_state, headed=headed)
            if headed:
                context.page.goto = self._boom
            return context

        @staticmethod
        async def _boom(*_: Any, **__: Any) -> None:
            raise PlaywrightError("navigation failed")

    contexts = BadPage()
    outcome = await execute_run(
        session_factory,
        contexts,
        run,
        artifacts_dir=tmp_path,
        executor=StuckOnce(),
        settings=_settings(),
    )

    assert [c.close_calls for c, _, _ in contexts.opened] == [1, 1]
    assert outcome.error == guards.REASON_HEAL_BUDGET


class Gated:
    """Two headed runs that share a gate. Each blocks in its first step until released."""

    def __init__(self) -> None:
        self.release: dict[uuid.UUID, asyncio.Event] = {}
        self.started: dict[uuid.UUID, asyncio.Event] = {}

    async def __call__(self, ctx: StepContext) -> StepResult:
        if ctx.step.order == 1:
            self.started.setdefault(ctx.run_id, asyncio.Event()).set()
            await self.release.setdefault(ctx.run_id, asyncio.Event()).wait()
        return StepResult(status=StepStatus.PASSED)

    def start(
        self, factory: Factory, contexts: Contexts, gate: DisplayGate, run: Run, tmp_path: Path
    ) -> "asyncio.Task[RunOutcome]":
        return asyncio.create_task(
            execute_run(
                factory,
                contexts,
                run,
                artifacts_dir=tmp_path,
                executor=self,
                settings=_settings(),
                display_gate=gate,
            )
        )


async def _settle() -> None:
    await asyncio.sleep(POLL * 10)


async def test_two_headed_runs_never_hold_the_display_together(
    session_factory: Factory, tmp_path: Path
) -> None:
    first = await _claimed(session_factory, headed=True)
    second = await _claimed(session_factory, headed=True)
    contexts, gate, gated = Contexts(), DisplayGate(), Gated()

    task_a = gated.start(session_factory, contexts, gate, first, tmp_path)
    await asyncio.wait_for(gated.started.setdefault(first.id, asyncio.Event()).wait(), 5)
    task_b = gated.start(session_factory, contexts, gate, second, tmp_path)
    await _settle()
    waiting = len(contexts.opened)
    gated.release.setdefault(first.id, asyncio.Event()).set()
    gated.release.setdefault(second.id, asyncio.Event()).set()
    outcomes = [await task_a, await task_b]

    assert waiting == 1
    assert [o.status for o in outcomes] == [RunStatus.SUCCESS, RunStatus.SUCCESS]
    assert contexts.most_headed_open == 1
    assert not gate.is_held()


async def test_a_waiting_run_proceeds_once_the_first_is_cancelled(
    session_factory: Factory, tmp_path: Path
) -> None:
    first = await _claimed(session_factory, headed=True)
    second = await _claimed(session_factory, headed=True)
    contexts, gate, gated = Contexts(), DisplayGate(), Gated()
    task_a = gated.start(session_factory, contexts, gate, first, tmp_path)
    await asyncio.wait_for(gated.started.setdefault(first.id, asyncio.Event()).wait(), 5)
    task_b = gated.start(session_factory, contexts, gate, second, tmp_path)
    await _settle()

    async with session_factory() as session:
        await run_service.cancel_run(session, first.id)
    gated.release.setdefault(first.id, asyncio.Event()).set()
    gated.release.setdefault(second.id, asyncio.Event()).set()
    outcome_a, outcome_b = await task_a, await task_b

    assert outcome_a.status == RunStatus.CANCELLED
    assert outcome_b.status == RunStatus.SUCCESS
    assert contexts.most_headed_open == 1


async def test_a_cancelled_waiter_exits_cleanly_without_opening_a_browser(
    session_factory: Factory, tmp_path: Path
) -> None:
    first = await _claimed(session_factory, headed=True)
    second = await _claimed(session_factory, headed=True)
    contexts, gate, gated = Contexts(), DisplayGate(), Gated()
    task_a = gated.start(session_factory, contexts, gate, first, tmp_path)
    await asyncio.wait_for(gated.started.setdefault(first.id, asyncio.Event()).wait(), 5)
    task_b = gated.start(session_factory, contexts, gate, second, tmp_path)
    await _settle()

    async with session_factory() as session:
        await run_service.cancel_run(session, second.id)
    outcome_b = await asyncio.wait_for(task_b, 5)
    held_by_first = gate.is_held()
    gated.release.setdefault(first.id, asyncio.Event()).set()
    outcome_a = await task_a

    assert (outcome_b.status, outcome_b.error) == (RunStatus.CANCELLED, CANCELLED_BY_USER)
    assert held_by_first and not gate.is_held()
    assert len(contexts.opened) == 1
    assert outcome_a.status == RunStatus.SUCCESS


async def test_a_waiter_past_its_time_limit_fails_instead_of_hanging(
    session_factory: Factory, tmp_path: Path
) -> None:
    holder = DisplayGate()
    assert await holder.acquire(_never, POLL) is None
    run = await _claimed(session_factory, headed=True)

    outcome = await execute_run(
        session_factory,
        Contexts(),
        run,
        artifacts_dir=tmp_path,
        executor=StuckOnce(),
        settings=_settings(max_run_minutes=0.0002),
        display_gate=holder,
    )

    assert (outcome.status, outcome.error) == (RunStatus.FAILED, guards.REASON_MAX_RUN_TIME)


async def _never() -> str | None:
    return None


async def test_a_run_needing_a_dead_display_fails_loudly(
    session_factory: Factory, tmp_path: Path
) -> None:
    gate = DisplayGate()
    gate.mark_failed("down")
    run = await _claimed(session_factory, headed=True)
    contexts = Contexts()

    outcome = await execute_run(
        session_factory,
        contexts,
        run,
        artifacts_dir=tmp_path,
        executor=StuckOnce(),
        settings=_settings(),
        display_gate=gate,
    )

    assert (outcome.status, outcome.error) == (RunStatus.FAILED, "display_unavailable")
    assert contexts.opened == []


async def test_a_headless_run_that_pauses_waits_for_the_display_before_relaunching(
    session_factory: Factory, tmp_path: Path
) -> None:
    gate = DisplayGate()
    assert await gate.acquire(_never, POLL) is None
    run = await _claimed(session_factory)
    contexts = Contexts()
    task = asyncio.create_task(
        execute_run(
            session_factory,
            contexts,
            run,
            artifacts_dir=tmp_path,
            executor=StuckOnce(),
            settings=_settings(),
            display_gate=gate,
        )
    )
    await _settle()
    still_headless = [headed for _, _, headed in contexts.opened]
    paused_early = (await _run(session_factory, run)).status == RunStatus.PAUSED

    gate.release()
    await _wait_for_status(session_factory, run, RunStatus.PAUSED)
    await _resume(session_factory, run, mark_step_done=True)
    outcome = await task

    assert still_headless == [False] and not paused_early
    assert outcome.status == RunStatus.SUCCESS
    assert not gate.is_held()


async def test_a_resume_that_commits_before_the_timeout_wins(
    session_factory: Factory, monkeypatch: pytest.MonkeyPatch
) -> None:
    run = await _claimed(session_factory)
    async with session_factory() as session, session.begin():
        stored = await session.get(Run, run.id)
        assert stored is not None
        stored.status = RunStatus.PAUSED
    now = [0.0]
    guard = guards.TakeoverGuard(60.0, clock=lambda: now[0])
    now[0] = 61.0  # the clock says the pause timed out...
    real_read = takeover._read
    calls = 0

    async def stale_read(*args: Any) -> Any:
        nonlocal calls
        snapshot = await real_read(*args)
        calls += 1
        if calls == 1:  # ...but a resume commits right after this read of `paused`
            async with session_factory() as session, session.begin():
                await session.execute(
                    update(Run).where(Run.id == run.id).values(status=RunStatus.RUNNING)
                )
        return snapshot

    monkeypatch.setattr(takeover, "_read", stale_read)

    resolution = await takeover.wait_for_resume(
        session_factory,
        run.id,
        1,
        guard=guard,
        poll_interval_seconds=POLL,
        should_stop=lambda: False,
    )

    stored_run = await _run(session_factory, run)
    assert resolution.kind == takeover.ResolutionKind.RESUMED
    assert stored_run.status == RunStatus.RUNNING


async def test_a_pause_still_paused_at_the_timeout_is_failed_in_the_database(
    session_factory: Factory,
) -> None:
    run = await _claimed(session_factory)
    async with session_factory() as session, session.begin():
        stored = await session.get(Run, run.id)
        assert stored is not None
        stored.status = RunStatus.PAUSED
    guard = guards.TakeoverGuard(60.0, clock=iter([0.0, 61.0, 61.0]).__next__)

    resolution = await takeover.wait_for_resume(
        session_factory,
        run.id,
        1,
        guard=guard,
        poll_interval_seconds=POLL,
        should_stop=lambda: False,
    )

    stored_run = await _run(session_factory, run)
    assert resolution.kind == takeover.ResolutionKind.TIMED_OUT
    assert (stored_run.status, stored_run.error) == (
        RunStatus.FAILED,
        guards.REASON_TAKEOVER_TIMEOUT,
    )


async def test_the_display_is_released_only_after_a_twice_cancelled_close_really_ends() -> None:
    gate = DisplayGate()
    lease = DisplayLease(gate)

    async def never() -> str | None:
        return None

    await lease.acquire(never, POLL)
    close_may_finish = asyncio.Event()

    async def slow_close() -> str:
        await close_may_finish.wait()
        return "closed"

    waiter = asyncio.create_task(_close_then_release(lease, slow_close()))
    await asyncio.sleep(POLL)
    waiter.cancel()  # the shielded close keeps going; a second cancel must not free the display
    await asyncio.sleep(POLL)
    assert waiter.cancelled() or not waiter.done()
    waiter.cancel()
    await asyncio.gather(waiter, return_exceptions=True)

    assert gate.is_held()

    close_may_finish.set()
    await asyncio.sleep(POLL)

    assert not gate.is_held()
    assert not lease.held


async def test_a_failing_close_still_releases_the_display() -> None:
    gate = DisplayGate()
    lease = DisplayLease(gate)

    async def never() -> str | None:
        return None

    await lease.acquire(never, POLL)

    async def broken_close() -> None:
        raise PlaywrightError("context already gone")

    with pytest.raises(PlaywrightError):
        await _close_then_release(lease, broken_close())

    assert not gate.is_held()
