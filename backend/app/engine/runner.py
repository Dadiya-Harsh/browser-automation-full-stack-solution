"""Executes one claimed run: load the workflow, open an isolated context, run the steps.

Step actions are plugged in through `StepExecutor` (see steps.py). The context is always closed.
"""

import asyncio
import logging
import uuid
from collections.abc import Awaitable, Callable, Coroutine
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Protocol

from playwright.async_api import BrowserContext, Page
from playwright.async_api import Error as PlaywrightError
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings, get_settings
from app.engine import artifacts, browser, guards, takeover
from app.engine.display import DisplayGate, DisplayLease
from app.engine.healer import AiHealer
from app.engine.queue import CANCELLED_BY_USER, WORKER_STOPPED, SessionFactory
from app.engine.step_types import RunState
from app.engine.steps import StepContext, StepExecutor, StepResult, execute_step
from app.engine.templates import references_credential
from app.models import (
    Credential,
    Document,
    Profile,
    Run,
    RunDownload,
    RunStep,
    Workflow,
    WorkflowStep,
)
from app.models.enums import RunStatus, StepAction, StepStatus
from app.services import settings as settings_service
from app.services import storage

logger = logging.getLogger(__name__)

MAX_ERROR_LENGTH = 2000
MAX_INTENT_LENGTH = 120
PRE_PAUSE_TRACE = "trace-before-pause.zip"
WORKFLOW_MISSING = "workflow_deleted"
BLANK_URL = "about:blank"


class ContextFactory(Protocol):
    async def new_context(
        self, storage_state: dict[str, Any] | None = None, *, headed: bool = False
    ) -> BrowserContext: ...


@dataclass
class RunOutcome:
    status: RunStatus
    error: str | None = None
    trace: str | None = None
    # The step that failed the run, for the circuit breaker. None for non-step failures.
    failed_step_id: uuid.UUID | None = None


@dataclass
class _Browser:
    """The run's context and page. A headless run swaps both when it relaunches headed."""

    contexts: ContextFactory
    context: BrowserContext
    page: Page
    headed: bool
    lease: DisplayLease


@dataclass
class _Plan:
    workflow: Workflow
    steps: list[WorkflowStep]
    credential: Credential | None
    profile: Profile | None = None
    # Profile file key -> absolute path of the stored document.
    profile_files: dict[str, Path] = field(default_factory=dict)


def _short(message: str) -> str:
    return message[:MAX_ERROR_LENGTH]


async def _load_profile_files(
    session: AsyncSession, profile: Profile, artifacts_dir: Path
) -> dict[str, Path]:
    """Map each profile file key to its stored document. Missing documents are left out."""
    ids = {key: _as_uuid(value) for key, value in (profile.files or {}).items()}
    wanted = [doc_id for doc_id in ids.values() if doc_id is not None]
    documents = {
        doc.id: doc
        for doc in (await session.scalars(select(Document).where(Document.id.in_(wanted)))).all()
    }
    return {
        key: storage.resolve_path(artifacts_dir, documents[doc_id].storage_path)
        for key, doc_id in ids.items()
        if doc_id is not None and doc_id in documents
    }


def _as_uuid(value: str) -> uuid.UUID | None:
    try:
        return uuid.UUID(str(value))
    except ValueError:
        return None


async def _load_plan(session: AsyncSession, run: Run, artifacts_dir: Path) -> _Plan | None:
    if run.workflow_id is None:
        return None
    workflow = await session.get(Workflow, run.workflow_id)
    if workflow is None:
        return None
    steps = list(
        (
            await session.scalars(
                select(WorkflowStep)
                .where(WorkflowStep.workflow_id == workflow.id)
                .order_by(WorkflowStep.order)
            )
        ).all()
    )
    credential = (
        await session.get(Credential, workflow.credential_id) if workflow.credential_id else None
    )
    profile_id = run.profile_id or workflow.profile_id
    profile = await session.get(Profile, profile_id) if profile_id else None
    files = await _load_profile_files(session, profile, artifacts_dir) if profile else {}
    return _Plan(workflow, steps, credential, profile, files)


async def _record_step(
    factory: SessionFactory,
    run: Run,
    step: WorkflowStep,
    result: StepResult,
    duration_ms: int,
    ai_calls: int = 0,
) -> None:
    """Written as soon as the step finishes so a crash keeps the steps already done."""
    async with factory() as session, session.begin():
        # A step retried after a takeover rewrites its own row: one row per step order.
        row = await session.scalar(
            select(RunStep).where(RunStep.run_id == run.id, RunStep.step_order == step.order)
        )
        if row is None:
            row = RunStep(run_id=run.id, step_order=step.order)
            session.add(row)
        row.step_id = step.id
        row.action = step.action
        row.intent = step.intent
        row.status = result.status
        row.used_selector = result.used_selector
        row.value_preview = result.value_preview
        row.attempts = result.attempts
        row.started_at = func.now()
        row.duration_ms = duration_ms
        row.error = result.error
        row.error_detail = result.error_detail
        row.page_url = result.page_url
        row.screenshot_path = result.screenshot_path
        row.dom_path = result.dom_path
        row.pruned_dom_path = result.pruned_dom_path
        row.heal_id = result.heal_id
        session.add_all(
            RunDownload(
                run_id=run.id,
                step_order=step.order,
                filename=download.filename,
                path=str(download.path),
                size_bytes=download.size_bytes,
            )
            for download in result.downloads
        )
        stored = await session.get(Run, run.id)
        if stored is not None:
            stored.current_step = step.order
            stored.ai_calls = ai_calls


async def _is_cancelled(factory: SessionFactory, run_id: uuid.UUID) -> bool:
    """The API cancels a running run by setting its status; the worker checks between steps."""
    async with factory() as session:
        return await session.scalar(select(Run.status).where(Run.id == run_id)) == (
            RunStatus.CANCELLED
        )


def login_block(steps: list[WorkflowStep]) -> frozenset[int]:
    """Orders of the login steps: up to the last credential step, plus the click that submits."""
    last = max((i for i, step in enumerate(steps) if references_credential(step)), default=None)
    if last is None:
        return frozenset()
    block = {step.order for step in steps[: last + 1]}
    submit = next((s for s in steps[last + 1 :] if s.action == StepAction.CLICK), None)
    if submit is not None:
        block.add(submit.order)
    return frozenset(block)


async def _execute_within_deadline(
    executor: StepExecutor, context: StepContext, guard: guards.RunGuard
) -> StepResult:
    """Run one step, but never past the run's remaining time."""
    deadline = asyncio.timeout(guard.remaining_seconds())
    try:
        async with deadline:
            return await executor(context)
    except TimeoutError:
        if not deadline.expired():
            raise
        raise guards.GuardViolation(
            guards.REASON_MAX_RUN_TIME, "run exceeded its maximum run time"
        ) from None


async def _reload_step(factory: SessionFactory, step: WorkflowStep) -> WorkflowStep:
    """The step as stored now: a human may have saved a new selector while the run was paused."""
    async with factory() as session:
        stored = await session.get(WorkflowStep, step.id)
    return stored or step


def _pause_reason(step: WorkflowStep, result: StepResult) -> str:
    return _short(
        f"Step {step.order} ({step.intent[:MAX_INTENT_LENGTH]}) could not be fixed automatically:"
        f" {result.error or 'step failed'}"
    )


def _display_interrupt(
    factory: SessionFactory, run: Run, guard: guards.RunGuard, should_stop: Callable[[], bool]
) -> Callable[[], Awaitable[str | None]]:
    """Why a run waiting for the display should give up: shutdown, cancel or its time limit."""

    async def interrupted() -> str | None:
        if should_stop():
            return WORKER_STOPPED
        if await _is_cancelled(factory, run.id):
            return CANCELLED_BY_USER
        if guard.remaining_seconds() <= 0:
            return guards.REASON_MAX_RUN_TIME
        return None

    return interrupted


async def _open_headed(
    live: _Browser, storage_state: dict[str, Any], url: str
) -> tuple[BrowserContext, Page]:
    """A headed context on the same URL. A half-built one is closed before the error escapes."""
    context = await live.contexts.new_context(storage_state, headed=True)
    try:
        await context.tracing.start(screenshots=True, snapshots=True)
        page = await context.new_page()
        if url and url != BLANK_URL:
            await page.goto(url, wait_until="domcontentloaded")
    except BaseException:
        await context.close()
        raise
    return context, page


async def _relaunch_headed(
    live: _Browser, run: Run, artifacts_dir: Path, secrets: set[str]
) -> None:
    """Move a headless run to a headed browser on the virtual display, same URL and session.

    The new context opens first: if that fails the old one is untouched, so the run still closes
    it once and keeps its trace. Typed-but-unsaved form data does not survive: only the page URL
    and the storage state do.
    """
    storage_state = dict(await live.context.storage_state())
    context, page = await _open_headed(live, storage_state, live.page.url)
    old, live.context, live.page, live.headed = live.context, context, page, True
    pre_pause_trace = browser.trace_path(artifacts_dir, run.id).with_name(PRE_PAUSE_TRACE)
    await _finish_context(
        old, trace_file=pre_pause_trace, state_file=None, save_state=False, secrets=secrets
    )
    logger.info("run relaunched headed for takeover", extra={"run_id": str(run.id)})


def _display_wait_resolution(reason: str) -> takeover.Resolution | None:
    """How a wait for the display that was given up ends the run; None just fails the step."""
    if reason == CANCELLED_BY_USER:
        return takeover.Resolution(takeover.ResolutionKind.ENDED)
    if reason == WORKER_STOPPED:
        return takeover.Resolution(takeover.ResolutionKind.STOPPED)
    logger.error("no display for takeover", extra={"reason": reason})
    return None


async def _hand_to_human(
    factory: SessionFactory,
    run: Run,
    step: WorkflowStep,
    result: StepResult,
    live: _Browser,
    state: RunState,
    settings: Settings,
    artifacts_dir: Path,
    should_stop: Callable[[], bool],
) -> takeover.Resolution | None:
    """Pause the run and wait. None means takeover could not start and the step just fails."""
    if not settings.takeover_enabled:
        return None
    if not live.headed:
        interrupted = _display_interrupt(factory, run, state.guard, should_stop)
        wait_failed = await live.lease.acquire(interrupted, settings.takeover_poll_interval_seconds)
        if wait_failed is not None:
            return _display_wait_resolution(wait_failed)
        try:
            await _relaunch_headed(live, run, artifacts_dir, state.secrets)
        except (PlaywrightError, OSError):
            logger.error("could not relaunch headed for takeover", exc_info=True)
            live.lease.release()  # the run carries on headless; do not keep the display locked
            return None
    if not await takeover.pause_run(factory, run.id, _pause_reason(step, result)):
        return takeover.Resolution(takeover.ResolutionKind.ENDED)
    loop = asyncio.get_running_loop()
    paused_at = loop.time()
    try:
        resolution = await takeover.wait_for_resume(
            factory,
            run.id,
            step.order,
            guard=guards.TakeoverGuard.from_settings(settings),
            poll_interval_seconds=settings.takeover_poll_interval_seconds,
            should_stop=should_stop,
        )
    finally:
        # However the wait ends, a read-write socket must not outlive the takeover.
        await asyncio.shield(live.lease.close_read_write())
    state.guard.credit_pause(loop.time() - paused_at)
    return resolution


def _ended_outcome(resolution: takeover.Resolution, step: WorkflowStep) -> RunOutcome | None:
    """The outcome when the wait did not end in a resume; None to carry on."""
    match resolution.kind:
        case takeover.ResolutionKind.ENDED:
            return RunOutcome(RunStatus.CANCELLED, CANCELLED_BY_USER)
        case takeover.ResolutionKind.STOPPED:
            return RunOutcome(RunStatus.FAILED, WORKER_STOPPED)
        case takeover.ResolutionKind.TIMED_OUT:
            # Nobody fixed the step, so it counts against it for the breaker like a failure.
            return RunOutcome(
                RunStatus.FAILED, guards.REASON_TAKEOVER_TIMEOUT, failed_step_id=step.id
            )
        case _:
            return None


async def _run_step(
    factory: SessionFactory,
    run: Run,
    context: StepContext,
    executor: StepExecutor,
    state: RunState,
) -> tuple[StepResult, guards.GuardViolation | None]:
    """Run one step and record its row at once. A limit hit mid-step still leaves a failed row."""
    loop = asyncio.get_running_loop()
    started = loop.time()
    violation: guards.GuardViolation | None = None
    try:
        result = await _execute_within_deadline(executor, context, state.guard)
    except guards.GuardViolation as caught:
        violation = caught
        result = StepResult(status=StepStatus.FAILED, error=caught.reason)
    elapsed = int((loop.time() - started) * 1000)
    await _record_step(factory, run, context.step, result, elapsed, state.ai_calls)
    return result, violation


def _failure_outcome(
    step: WorkflowStep, result: StepResult, violation: guards.GuardViolation | None
) -> RunOutcome:
    """Only an exhausted heal budget counts against the step for the breaker; the clock does not."""
    if violation is None:
        return RunOutcome(
            RunStatus.FAILED, _short(result.error or "step_failed"), failed_step_id=step.id
        )
    blamed = step.id if isinstance(violation, guards.HealBudgetExhausted) else None
    return RunOutcome(RunStatus.FAILED, violation.reason, failed_step_id=blamed)


async def _run_steps(
    factory: SessionFactory,
    run: Run,
    plan: _Plan,
    live: _Browser,
    executor: StepExecutor,
    should_stop: Callable[[], bool],
    settings: Settings,
    artifacts_dir: Path,
    state: RunState,
    tolerant_steps: frozenset[int],
) -> RunOutcome:
    healer = AiHealer(factory, settings)
    plan_steps = {step.order: step for step in plan.steps}
    index = 0
    while index < len(plan.steps):
        step = plan.steps[index]
        if should_stop():
            return RunOutcome(RunStatus.FAILED, WORKER_STOPPED)
        if await _is_cancelled(factory, run.id):
            return RunOutcome(RunStatus.CANCELLED, CANCELLED_BY_USER)
        try:
            state.guard.start_step()
        except guards.GuardViolation as limit:
            return RunOutcome(RunStatus.FAILED, limit.reason)
        context = StepContext(
            run.id,
            plan.workflow,
            step,
            live.page,
            plan.credential,
            profile=plan.profile,
            profile_files=plan.profile_files,
            settings=settings,
            artifacts_dir=artifacts_dir,
            state=state,
            plan_steps=plan_steps,
            session_tolerant=step.order in tolerant_steps,
            healer=healer,
        )
        result, violation = await _run_step(factory, run, context, executor, state)
        if result.status != StepStatus.FAILED:
            index += 1
            continue
        needs_human = isinstance(violation, guards.HealBudgetExhausted) or (
            violation is None and result.needs_human
        )
        resolution = (
            await _hand_to_human(
                factory, run, step, result, live, state, settings, artifacts_dir, should_stop
            )
            if needs_human
            else None
        )
        if resolution is None:
            return _failure_outcome(step, result, violation)
        if (ended := _ended_outcome(resolution, step)) is not None:
            return ended
        if resolution.step_done:
            index += 1
        else:
            plan.steps[index] = plan_steps[step.order] = await _reload_step(factory, step)
    return RunOutcome(RunStatus.SUCCESS)


def _discard_trace(trace_file: Path) -> None:
    try:
        trace_file.unlink(missing_ok=True)
    except OSError:
        logger.error("could not delete an unredacted trace", exc_info=True)


async def _save_trace(context: BrowserContext, trace_file: Path, secrets: set[str]) -> str | None:
    """Stop tracing and mask the secrets. A trace that can't be masked is deleted, never kept."""
    try:
        await context.tracing.stop(path=str(trace_file))
        await asyncio.to_thread(artifacts.redact_trace, trace_file, secrets)
    except Exception:
        logger.error("could not save a redacted trace, discarding it", exc_info=True)
        _discard_trace(trace_file)
        return None
    return str(trace_file)


async def _save_session(context: BrowserContext, state_file: Path) -> None:
    try:
        browser.write_storage_state(state_file, dict(await context.storage_state()))
    except Exception:
        logger.error("could not save the login session", exc_info=True)


async def _finish_context(
    context: BrowserContext,
    *,
    trace_file: Path,
    state_file: Path | None,
    save_state: bool,
    secrets: set[str],
) -> str | None:
    """Save the trace and session, then close. Closing runs even if saving fails."""
    try:
        saved_trace = await _save_trace(context, trace_file, secrets)
        if save_state and state_file is not None:
            await _save_session(context, state_file)
    finally:
        await context.close()
    return saved_trace


async def _finalize(
    factory: SessionFactory,
    run: Run,
    outcome: RunOutcome,
    credential: Credential | None,
    breaker_threshold: int | None = None,
) -> None:
    """Write the final status and, in the same transaction, the breaker counters, so a crash
    cannot leave a finished run uncounted."""
    async with factory() as session, session.begin():
        stored = await session.get(Run, run.id)
        if stored is not None:
            # A cancel from the API already set the final status and time; keep them.
            if stored.status != RunStatus.CANCELLED:
                stored.status = outcome.status
                stored.error = outcome.error
                stored.finished_at = func.now()
            stored.trace_path = outcome.trace
            stored.takeover_active = False
            stored.pause_reason = None
        if credential is not None:
            stored_credential = await session.get(Credential, credential.id)
            if stored_credential is not None:
                stored_credential.last_used_at = func.now()
        if breaker_threshold is not None and run.workflow_id is not None:
            await guards.apply_run_result(
                session,
                run.workflow_id,
                failed_step_id=outcome.failed_step_id,
                threshold=breaker_threshold,
            )


def _counts_for_breaker(outcome: RunOutcome) -> bool:
    """Stops, cancels and limit hits are not the step's fault; successes and step failures are."""
    return outcome.status == RunStatus.SUCCESS or outcome.failed_step_id is not None


def _session_failed(outcome: RunOutcome) -> bool:
    """A failure after loading a saved session may mean it expired. A stop is not its fault."""
    return outcome.status == RunStatus.FAILED and outcome.error != WORKER_STOPPED


async def _save_session_path(
    factory: SessionFactory, credential: Credential, state_file: Path
) -> None:
    async with factory() as session, session.begin():
        stored = await session.get(Credential, credential.id)
        if stored is not None:
            stored.storage_state_path = str(state_file)


async def _load_session(
    factory: SessionFactory,
    credential: Credential | None,
    state_file: Path | None,
    artifacts_dir: Path,
) -> dict[str, Any] | None:
    """The DB column is the source of truth: a file nobody points to is never loaded."""
    if credential is None or state_file is None or credential.storage_state_path is None:
        return None
    state = browser.load_storage_state(state_file)
    if state is None:
        await _drop_session(factory, credential, artifacts_dir)
    return state


async def _drop_session(
    factory: SessionFactory, credential: Credential, artifacts_dir: Path
) -> None:
    """Forget a saved session (DB pointer and file) so the next run logs in fresh."""
    async with factory() as session, session.begin():
        stored = await session.get(Credential, credential.id)
        if stored is not None:
            stored.storage_state_path = None
    try:
        browser.delete_session_file(artifacts_dir, credential.id)
    except OSError:
        logger.error(
            "could not delete the saved session file",
            extra={"credential_id": str(credential.id)},
            exc_info=True,
        )
    logger.info("saved session cleared", extra={"credential_id": str(credential.id)})


def _display_wait_outcome(reason: str) -> RunOutcome:
    if reason == CANCELLED_BY_USER:
        return RunOutcome(RunStatus.CANCELLED, CANCELLED_BY_USER)
    return RunOutcome(RunStatus.FAILED, reason)


def _wants_headed(plan: _Plan, run: Run, settings: Settings) -> bool:
    """A run asked to be headed stays headed even when its workflow is headless."""
    return bool(run.headed or plan.workflow.headed) and settings.takeover_enabled


async def _open_browser(
    contexts: ContextFactory,
    saved_state: dict[str, Any] | None,
    lease: DisplayLease,
    *,
    headed: bool,
) -> _Browser:
    # Headless is the plain call, so a context factory without the `headed` option still works.
    context = (
        await contexts.new_context(saved_state, headed=True)
        if headed
        else await contexts.new_context(saved_state)
    )
    try:
        await context.tracing.start(screenshots=True, snapshots=True)
        page = await context.new_page()
    except BaseException:
        await context.close()
        raise
    return _Browser(contexts, context, page, headed, lease)


async def _close_then_release[T](lease: DisplayLease, finish: Coroutine[Any, Any, T]) -> T:
    """Await `finish` shielded, and release the display only once it has really ended.

    A second cancellation during the shielded close stops this await but not the task, so the
    release runs in the task's done-callback: the next run never gets the display while the old
    browser context is still closing.
    """
    task = asyncio.ensure_future(finish)
    task.add_done_callback(lambda _: lease.release())
    return await asyncio.shield(task)


async def _settings_with_overrides(factory: SessionFactory, base: Settings) -> Settings:
    """A per-run copy of the settings with the limits saved from the dashboard applied."""
    async with factory() as session:
        overrides = await settings_service.load_overrides(session)
    return base.model_copy(update=overrides) if overrides else base


async def execute_run(
    factory: SessionFactory,
    contexts: ContextFactory,
    run: Run,
    *,
    artifacts_dir: Path,
    should_stop: Callable[[], bool] = lambda: False,
    executor: StepExecutor = execute_step,
    settings: Settings | None = None,
    display_gate: DisplayGate | None = None,
) -> RunOutcome:
    """Run a claimed run to a final status. Cancellation marks the run `worker_stopped`.

    A run on the virtual display holds `display_gate` until its context is closed, because the
    worker has one screen and runs on it must not overlap.
    """
    async with factory() as session:
        plan = await _load_plan(session, run, artifacts_dir)
    if plan is None:
        outcome = RunOutcome(RunStatus.FAILED, WORKFLOW_MISSING)
        await _finalize(factory, run, outcome, None)
        return outcome
    try:
        guards.ensure_runnable(plan.workflow)
    except guards.GuardViolation as violation:
        outcome = RunOutcome(RunStatus.FAILED, violation.reason)
        await _finalize(factory, run, outcome, None)
        return outcome
    settings = await _settings_with_overrides(factory, settings or get_settings())

    state_file = (
        browser.session_path(artifacts_dir, plan.credential.id) if plan.credential else None
    )
    saved_state = await _load_session(factory, plan.credential, state_file, artifacts_dir)
    tolerant_steps = login_block(plan.steps) if saved_state is not None else frozenset()
    run_state = RunState(guard=guards.RunGuard.from_settings(settings))
    outcome = RunOutcome(RunStatus.FAILED, "internal_error")
    cancelled: asyncio.CancelledError | None = None
    live: _Browser | None = None
    lease = DisplayLease(display_gate or DisplayGate())
    trace_file = browser.trace_path(artifacts_dir, run.id)
    try:
        wait_failed = (
            await lease.acquire(
                _display_interrupt(factory, run, run_state.guard, should_stop),
                settings.takeover_poll_interval_seconds,
            )
            if _wants_headed(plan, run, settings)
            else None
        )
        if wait_failed is not None:
            outcome = _display_wait_outcome(wait_failed)
        else:
            live = await _open_browser(
                contexts, saved_state, lease, headed=_wants_headed(plan, run, settings)
            )
            outcome = await _run_steps(
                factory,
                run,
                plan,
                live,
                executor,
                should_stop,
                settings,
                artifacts_dir,
                run_state,
                tolerant_steps,
            )
    except asyncio.CancelledError as exc:
        outcome, cancelled = RunOutcome(RunStatus.FAILED, WORKER_STOPPED), exc
    except Exception as exc:
        logger.error("run crashed", extra={"run_id": str(run.id)}, exc_info=True)
        outcome = RunOutcome(RunStatus.FAILED, _short(f"{type(exc).__name__}: {exc}"))
    finally:
        # Shielded so a cancellation still saves artifacts and closes the context.
        if live is None:
            lease.release()
        else:
            outcome.trace = await _close_then_release(
                lease,
                _finish_context(
                    live.context,
                    trace_file=trace_file,
                    state_file=state_file,
                    save_state=outcome.status == RunStatus.SUCCESS,
                    secrets=run_state.secrets,
                ),
            )
    if saved_state is not None and _session_failed(outcome) and plan.credential:
        await asyncio.shield(_drop_session(factory, plan.credential, artifacts_dir))
    if outcome.status == RunStatus.SUCCESS and plan.credential and state_file:
        await _save_session_path(factory, plan.credential, state_file)
    threshold = settings.breaker_failures_in_a_row if _counts_for_breaker(outcome) else None
    await asyncio.shield(_finalize(factory, run, outcome, plan.credential, threshold))
    logger.info("run finished", extra={"run_id": str(run.id), "status": outcome.status.value})
    if cancelled is not None:
        raise cancelled
    return outcome
