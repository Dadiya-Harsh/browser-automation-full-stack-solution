"""Human takeover of a paused run: start control, resume, and the live-view ticket checks.

The worker and the API talk through the database only. Resuming with `mark_step_done` rewrites
the stuck `run_steps` row as done, so the worker sees the step is no longer failed and moves on;
otherwise the row stays failed and the worker retries the step (with a reloaded selector).
"""

import logging
import uuid
from urllib.parse import quote

from fastapi import status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings
from app.core.errors import AppError, ErrorCode
from app.models import HealEvent, Run, RunStep, Workflow, WorkflowStep
from app.models.enums import HealKind, HealSource, RunStatus, StepStatus
from app.schemas.runs import MAX_SELECTOR_LENGTH, LiveTicket, ResumeRequest, RunDetail
from app.services import live_ticket
from app.services import runs as run_service

logger = logging.getLogger(__name__)

KIND_MANUAL = "manual"
RESULT_PASSED = "passed"
LIVE_STATUSES = (RunStatus.RUNNING, RunStatus.PAUSED)
WS_PATH = "/vnc/websockify"
MANUAL_HEAL_REASON = "Selector given by a human during takeover"
HTTP_UNPROCESSABLE = 422
SELECTOR_FIELD = "new_selector"


def _invalid_selector(message: str) -> AppError:
    return AppError(
        ErrorCode.VALIDATION_ERROR,
        message,
        HTTP_UNPROCESSABLE,
        {"field": SELECTOR_FIELD},
    )


def validate_selector(raw: str) -> str:
    """The trimmed selector a human typed, or a 422 when it cannot be a usable selector.

    Syntax is left to Playwright: text selectors may hold any quote or bracket, and a selector that
    does not parse just fails when the step runs and pauses the run again."""
    selector = raw.strip()
    if not selector:
        raise _invalid_selector("The selector is empty")
    if len(selector) > MAX_SELECTOR_LENGTH:
        raise _invalid_selector(f"The selector is longer than {MAX_SELECTOR_LENGTH} characters")
    if any(not char.isprintable() for char in selector):
        raise _invalid_selector("The selector contains control characters")
    return selector


def _conflict(message: str) -> AppError:
    return AppError(ErrorCode.CONFLICT, message, status.HTTP_409_CONFLICT)


async def _locked_paused_run(session: AsyncSession, run_id: uuid.UUID) -> Run:
    run = (await session.scalars(select(Run).where(Run.id == run_id).with_for_update())).first()
    if run is None:
        raise AppError(ErrorCode.NOT_FOUND, "Run not found", status.HTTP_404_NOT_FOUND)
    if run.status != RunStatus.PAUSED:
        raise _conflict("Run is not paused")
    return run


async def start_takeover(session: AsyncSession, run_id: uuid.UUID) -> RunDetail:
    run = await _locked_paused_run(session, run_id)
    run.takeover_active = True
    await session.commit()
    await session.refresh(run)
    logger.info("takeover started", extra={"run_id": str(run.id)})
    return await run_service.to_detail(session, run)


async def _stuck_step(session: AsyncSession, run_id: uuid.UUID) -> RunStep:
    stuck = (
        await session.scalars(
            select(RunStep)
            .where(RunStep.run_id == run_id, RunStep.status == StepStatus.FAILED)
            .order_by(RunStep.step_order.desc())
            .limit(1)
            .with_for_update()
        )
    ).first()
    if stuck is None:
        raise _conflict("Run has no stuck step to resume")
    return stuck


async def _save_manual_selector(
    session: AsyncSession, run: Run, stuck: RunStep, new_selector: str
) -> HealEvent:
    """Same rules as the AI path: the new selector becomes main, the old one moves to the front
    of the fallbacks and the change is logged as a heal with source `manual`."""
    step = (
        await session.get(WorkflowStep, stuck.step_id, with_for_update=True)
        if stuck.step_id
        else None
    )
    if step is None or run.workflow_id is None:
        raise _conflict("The stuck step no longer exists, so a selector cannot be saved on it")
    old = step.selector
    fallbacks = [s for s in [old, *step.fallback_selectors] if s and s != new_selector]
    step.selector, step.fallback_selectors = new_selector, list(dict.fromkeys(fallbacks))
    event = HealEvent(
        workflow_id=run.workflow_id,
        step_id=step.id,
        run_id=run.id,
        kind=HealKind.SELECTOR,
        source=HealSource.MANUAL,
        old_selector=old,
        new_selector=new_selector,
        reason=MANUAL_HEAL_REASON,
        verified=True,
    )
    session.add(event)
    await session.flush()
    return event


def _mark_done(stuck: RunStep, selector: str | None, heal: HealEvent | None) -> None:
    stuck.attempts = [
        *stuck.attempts,
        {"kind": KIND_MANUAL, "selector": selector, "result": RESULT_PASSED, "duration_ms": 0},
    ]
    stuck.status = StepStatus.HEALED if heal else StepStatus.PASSED
    stuck.error = None
    stuck.error_detail = None
    if heal is not None:
        stuck.heal_id = heal.id
        stuck.used_selector = selector


async def resume_run(session: AsyncSession, run_id: uuid.UUID, body: ResumeRequest) -> RunDetail:
    selector = validate_selector(body.new_selector) if body.new_selector is not None else None
    run = await _locked_paused_run(session, run_id)
    stuck = await _stuck_step(session, run.id)
    heal = await _save_manual_selector(session, run, stuck, selector) if selector else None
    if body.mark_step_done:
        _mark_done(stuck, selector, heal)
    run.status = RunStatus.RUNNING
    run.pause_reason = None
    run.takeover_active = False
    await session.commit()
    await session.refresh(run)
    logger.info(
        "run resumed",
        extra={"run_id": str(run.id), "mark_step_done": body.mark_step_done},
    )
    return await run_service.to_detail(session, run)


async def issue_live_ticket(
    session: AsyncSession, run_id: uuid.UUID, settings: Settings
) -> LiveTicket:
    run = await run_service.get_run(session, run_id)
    if not await is_viewable(session, run, settings):
        raise _conflict("Run has no live view: it is not running or paused, or not headed")
    view_only = not run.takeover_active
    ticket, expires_at = live_ticket.issue(run.id, view_only=view_only, settings=settings)
    return LiveTicket(
        ws_url=f"{WS_PATH}?ticket={quote(ticket)}", view_only=view_only, expires_at=expires_at
    )


async def is_viewable(session: AsyncSession, run: Run, settings: Settings) -> bool:
    """A headed run has a live view all run long; a headless one gets it once paused.

    A run is headed when its request asked for it or its workflow is headed.
    """
    if not settings.takeover_enabled or run.status not in LIVE_STATUSES:
        return False
    if run.status == RunStatus.PAUSED or run.headed:
        return True
    workflow = await session.get(Workflow, run.workflow_id) if run.workflow_id else None
    return workflow is not None and workflow.headed


async def authorize_vnc(session: AsyncSession, ticket: str, settings: Settings) -> str:
    """Check a ticket for nginx's `auth_request` and return the upstream `host:port` to use.

    Raises `InvalidTicket` for a bad ticket and `AppError` 403 when the run has no live view.
    View-only is enforced here, not trusted from the client: the read-write upstream is used
    only when the ticket allows it and a takeover is active right now.
    """
    claims = live_ticket.verify(ticket, settings=settings)
    run = await session.get(Run, claims.run_id)
    if run is None or not await is_viewable(session, run, settings):
        raise AppError(ErrorCode.FORBIDDEN, "No live view for this run", status.HTTP_403_FORBIDDEN)
    view_only = claims.view_only or not run.takeover_active
    port = settings.novnc_view_port if view_only else settings.novnc_port
    return f"{settings.novnc_host}:{port}"
