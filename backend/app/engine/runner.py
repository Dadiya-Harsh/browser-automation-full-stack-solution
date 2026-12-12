"""Executes one claimed run: load the workflow, open an isolated context, run the steps.

Step actions are plugged in through `StepExecutor` (see steps.py). The context is always closed.
"""

import asyncio
import logging
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Protocol

from playwright.async_api import BrowserContext, Page
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings, get_settings
from app.engine import artifacts, browser, guards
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
from app.services import storage

logger = logging.getLogger(__name__)

MAX_ERROR_LENGTH = 2000
WORKFLOW_MISSING = "workflow_deleted"


class ContextFactory(Protocol):
    async def new_context(self, storage_state: dict[str, Any] | None = None) -> BrowserContext: ...


@dataclass
class RunOutcome:
    status: RunStatus
    error: str | None = None
    trace: str | None = None
    # The step that failed the run, for the circuit breaker. None for non-step failures.
    failed_step_id: uuid.UUID | None = None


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
        session.add(
            RunStep(
                run_id=run.id,
                step_id=step.id,
                step_order=step.order,
                action=step.action,
                intent=step.intent,
                status=result.status,
                used_selector=result.used_selector,
                value_preview=result.value_preview,
                attempts=result.attempts,
                started_at=func.now(),
                duration_ms=duration_ms,
                error=result.error,
                error_detail=result.error_detail,
                page_url=result.page_url,
                screenshot_path=result.screenshot_path,
                dom_path=result.dom_path,
                pruned_dom_path=result.pruned_dom_path,
                heal_id=result.heal_id,
            )
        )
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


async def _run_steps(
    factory: SessionFactory,
    run: Run,
    plan: _Plan,
    page: Page,
    executor: StepExecutor,
    should_stop: Callable[[], bool],
    settings: Settings,
    artifacts_dir: Path,
    state: RunState,
    tolerant_steps: frozenset[int],
) -> RunOutcome:
    loop = asyncio.get_running_loop()
    healer = AiHealer(factory, settings)
    plan_steps = {step.order: step for step in plan.steps}
    for step in plan.steps:
        if should_stop():
            return RunOutcome(RunStatus.FAILED, WORKER_STOPPED)
        if await _is_cancelled(factory, run.id):
            return RunOutcome(RunStatus.CANCELLED, CANCELLED_BY_USER)
        try:
            state.guard.start_step()
        except guards.GuardViolation as violation:
            return RunOutcome(RunStatus.FAILED, violation.reason)
        started = loop.time()
        context = StepContext(
            run.id,
            plan.workflow,
            step,
            page,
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
        try:
            result = await _execute_within_deadline(executor, context, state.guard)
        except guards.GuardViolation as violation:
            # A limit hit mid-step still leaves a failed run_steps row for that step. Only an
            # exhausted heal budget counts against the step for the breaker; the clock does not.
            failed = StepResult(status=StepStatus.FAILED, error=violation.reason)
            elapsed = int((loop.time() - started) * 1000)
            await _record_step(factory, run, step, failed, elapsed, state.ai_calls)
            blamed = step.id if isinstance(violation, guards.HealBudgetExhausted) else None
            return RunOutcome(RunStatus.FAILED, violation.reason, failed_step_id=blamed)
        elapsed = int((loop.time() - started) * 1000)
        await _record_step(factory, run, step, result, elapsed, state.ai_calls)
        if result.status == StepStatus.FAILED:
            return RunOutcome(
                RunStatus.FAILED, _short(result.error or "step_failed"), failed_step_id=step.id
            )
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


async def execute_run(
    factory: SessionFactory,
    contexts: ContextFactory,
    run: Run,
    *,
    artifacts_dir: Path,
    should_stop: Callable[[], bool] = lambda: False,
    executor: StepExecutor = execute_step,
    settings: Settings | None = None,
) -> RunOutcome:
    """Run a claimed run to a final status. Cancellation marks the run `worker_stopped`."""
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
    settings = settings or get_settings()

    state_file = (
        browser.session_path(artifacts_dir, plan.credential.id) if plan.credential else None
    )
    saved_state = await _load_session(factory, plan.credential, state_file, artifacts_dir)
    tolerant_steps = login_block(plan.steps) if saved_state is not None else frozenset()
    run_state = RunState(guard=guards.RunGuard.from_settings(settings))
    outcome = RunOutcome(RunStatus.FAILED, "internal_error")
    cancelled: asyncio.CancelledError | None = None
    context: BrowserContext | None = None
    trace_file = browser.trace_path(artifacts_dir, run.id)
    try:
        context = await contexts.new_context(saved_state)
        await context.tracing.start(screenshots=True, snapshots=True)
        page = await context.new_page()
        outcome = await _run_steps(
            factory,
            run,
            plan,
            page,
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
        if context is not None:
            outcome.trace = await asyncio.shield(
                _finish_context(
                    context,
                    trace_file=trace_file,
                    state_file=state_file,
                    save_state=outcome.status == RunStatus.SUCCESS,
                    secrets=run_state.secrets,
                )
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
