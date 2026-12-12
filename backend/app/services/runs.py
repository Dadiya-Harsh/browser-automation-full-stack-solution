import asyncio
import logging
import uuid
from datetime import UTC, date, datetime, time, timedelta
from pathlib import Path

from fastapi import status
from sqlalchemy import String, cast, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError, ErrorCode
from app.core.pagination import Page, PageParams, paginate
from app.engine.queue import CANCELLED_BY_USER
from app.models import HealEvent, Run, RunDownload, RunStep, WorkflowStep
from app.models.enums import RunStatus, RunTrigger, StepStatus
from app.schemas.heals import PrunedDomRead
from app.schemas.runs import (
    DownloadList,
    DownloadRead,
    RunDetail,
    RunRead,
    RunStepDetail,
    RunStepRead,
)
from app.services import heals as heal_service
from app.services import storage

logger = logging.getLogger(__name__)

UNFINISHED_STATUSES = (RunStatus.QUEUED, RunStatus.RUNNING, RunStatus.PAUSED)
DONE_STEP_STATUSES = (StepStatus.PASSED, StepStatus.HEALED, StepStatus.SKIPPED)

MS_PER_SECOND = 1000
HTTP_UNPROCESSABLE = 422


def _not_found(what: str) -> AppError:
    return AppError(ErrorCode.NOT_FOUND, f"{what} not found", status.HTTP_404_NOT_FOUND)


def _invalid(message: str, field: str) -> AppError:
    return AppError(ErrorCode.VALIDATION_ERROR, message, HTTP_UNPROCESSABLE, {"field": field})


def _escape_like(text: str) -> str:
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def parse_statuses(raw: str | None) -> list[RunStatus]:
    if raw is None or not raw.strip():
        return []
    try:
        return [RunStatus(part.strip()) for part in raw.split(",") if part.strip()]
    except ValueError as exc:
        raise _invalid("status: unknown run status", "status") from exc


def _start_of_day(day: date) -> datetime:
    return datetime.combine(day, time.min, tzinfo=UTC)


async def list_runs(
    session: AsyncSession,
    params: PageParams,
    *,
    statuses: list[RunStatus],
    workflow_id: uuid.UUID | None,
    trigger: RunTrigger | None,
    date_from: date | None,
    date_to: date | None,
    q: str | None,
) -> Page[RunRead]:
    query = select(Run)
    if statuses:
        query = query.where(Run.status.in_(statuses))
    if workflow_id is not None:
        query = query.where(Run.workflow_id == workflow_id)
    if trigger is not None:
        query = query.where(Run.trigger == trigger)
    if date_from is not None:
        query = query.where(Run.queued_at >= _start_of_day(date_from))
    if date_to is not None:
        # `to` is a date, so the whole day counts.
        query = query.where(Run.queued_at < _start_of_day(date_to) + timedelta(days=1))
    if q:
        pattern = _escape_like(q.strip().lower())
        query = query.where(
            or_(
                cast(Run.id, String).like(f"{pattern}%", escape="\\"),
                Run.workflow_name.ilike(f"%{pattern}%", escape="\\"),
            )
        )
    page = await paginate(session, query.order_by(Run.queued_at.desc(), Run.id), params)
    reads = await _to_reads(session, page.items)
    return Page(items=reads, page=page.page, page_size=page.page_size, total=page.total)


async def _counts_by_run(
    session: AsyncSession, run_ids: list[uuid.UUID], *conditions: object
) -> dict[uuid.UUID, int]:
    rows = await session.execute(
        select(RunStep.run_id, func.count())
        .where(RunStep.run_id.in_(run_ids), *conditions)  # type: ignore[arg-type]
        .group_by(RunStep.run_id)
    )
    return {run_id: count for run_id, count in rows}


async def _workflow_step_counts(session: AsyncSession, runs: list[Run]) -> dict[uuid.UUID, int]:
    workflow_ids = {run.workflow_id for run in runs if run.workflow_id is not None}
    if not workflow_ids:
        return {}
    rows = await session.execute(
        select(WorkflowStep.workflow_id, func.count())
        .where(WorkflowStep.workflow_id.in_(workflow_ids))
        .group_by(WorkflowStep.workflow_id)
    )
    return {workflow_id: count for workflow_id, count in rows}


async def _download_counts(session: AsyncSession, run_ids: list[uuid.UUID]) -> dict[uuid.UUID, int]:
    rows = await session.execute(
        select(RunDownload.run_id, func.count())
        .where(RunDownload.run_id.in_(run_ids))
        .group_by(RunDownload.run_id)
    )
    return {run_id: count for run_id, count in rows}


def _duration_ms(run: Run) -> int | None:
    if run.started_at is None or run.finished_at is None:
        return None
    return int((run.finished_at - run.started_at).total_seconds() * MS_PER_SECOND)


async def _to_reads(session: AsyncSession, runs: list[Run]) -> list[RunRead]:
    if not runs:
        return []
    ids = [run.id for run in runs]
    recorded = await _counts_by_run(session, ids)
    done = await _counts_by_run(session, ids, RunStep.status.in_(DONE_STEP_STATUSES))
    healed = await _counts_by_run(session, ids, RunStep.status == StepStatus.HEALED)
    planned = await _workflow_step_counts(session, runs)
    downloads = await _download_counts(session, ids)
    return [
        RunRead(
            id=run.id,
            workflow_id=run.workflow_id,
            workflow_name=run.workflow_name,
            status=run.status,
            trigger=run.trigger,
            profile_id=run.profile_id,
            current_step=run.current_step,
            # The workflow may be deleted or edited since; fall back to what was recorded.
            steps_total=max(
                planned.get(run.workflow_id, 0) if run.workflow_id else 0,
                recorded.get(run.id, 0),
            ),
            steps_done=done.get(run.id, 0),
            healed_count=healed.get(run.id, 0),
            ai_calls=run.ai_calls,
            pause_reason=run.pause_reason,
            takeover_active=run.takeover_active,
            error=run.error,
            queued_at=run.queued_at,
            started_at=run.started_at,
            finished_at=run.finished_at,
            duration_ms=_duration_ms(run),
            has_trace=run.trace_path is not None,
            download_count=downloads.get(run.id, 0),
        )
        for run in runs
    ]


def _step_read(step: RunStep) -> RunStepRead:
    return RunStepRead(
        id=step.id,
        step_id=step.step_id,
        order=step.step_order,
        action=step.action,
        intent=step.intent,
        status=step.status,
        used_selector=step.used_selector,
        value_preview=step.value_preview,
        started_at=step.started_at,
        duration_ms=step.duration_ms,
        attempts=step.attempts,
        error=step.error,
        has_screenshot=step.screenshot_path is not None,
        has_dom=step.dom_path is not None,
        heal_id=step.heal_id,
    )


async def get_run(session: AsyncSession, run_id: uuid.UUID) -> Run:
    run = await session.get(Run, run_id)
    if run is None:
        raise _not_found("Run")
    return run


async def to_detail(session: AsyncSession, run: Run) -> RunDetail:
    (read,) = await _to_reads(session, [run])
    steps = await session.scalars(
        select(RunStep).where(RunStep.run_id == run.id).order_by(RunStep.step_order)
    )
    return RunDetail(**read.model_dump(), steps=[_step_read(step) for step in steps])


async def cancel_run(session: AsyncSession, run_id: uuid.UUID) -> RunDetail:
    """Mark the run cancelled. A running worker sees it before its next step and stops."""
    run = (await session.scalars(select(Run).where(Run.id == run_id).with_for_update())).first()
    if run is None:
        raise _not_found("Run")
    if run.status not in UNFINISHED_STATUSES:
        raise AppError(ErrorCode.CONFLICT, "Run has already finished", status.HTTP_409_CONFLICT)
    run.status = RunStatus.CANCELLED
    run.finished_at = func.now()
    run.error = CANCELLED_BY_USER
    run.takeover_active = False
    run.pause_reason = None
    await session.commit()
    await session.refresh(run)
    logger.info("run cancelled", extra={"run_id": str(run.id)})
    return await to_detail(session, run)


async def _existing_file(root: Path, relative: str | None, what: str) -> Path:
    if not relative:
        raise _not_found(what)
    path = storage.resolve_path(root, relative)
    if not await asyncio.to_thread(path.is_file):
        raise _not_found(what)
    return path


async def trace_file(session: AsyncSession, root: Path, run_id: uuid.UUID) -> tuple[Path, str]:
    run = await get_run(session, run_id)
    if run.status in UNFINISHED_STATUSES:
        raise _not_found("Trace")
    return await _existing_file(root, run.trace_path, "Trace"), f"run-{run.id}-trace.zip"


async def _get_run_step(session: AsyncSession, step_id: uuid.UUID) -> RunStep:
    step = await session.get(RunStep, step_id)
    if step is None:
        raise _not_found("Run step")
    return step


async def get_step_detail(session: AsyncSession, step_id: uuid.UUID) -> RunStepDetail:
    step = await _get_run_step(session, step_id)
    event = await session.get(HealEvent, step.heal_id) if step.heal_id else None
    return RunStepDetail(
        **_step_read(step).model_dump(),
        # Deliberate failures and guard stops store no longer text, so fall back to the reason.
        error_detail=step.error_detail or step.error,
        page_url=step.page_url,
        heal=await heal_service.heal_read(session, event) if event else None,
    )


async def pruned_dom(session: AsyncSession, root: Path, step_id: uuid.UUID) -> PrunedDomRead:
    step = await _get_run_step(session, step_id)
    return await heal_service.read_pruned_dom(root, step.pruned_dom_path)


async def screenshot_file(session: AsyncSession, root: Path, step_id: uuid.UUID) -> Path:
    step = await _get_run_step(session, step_id)
    return await _existing_file(root, step.screenshot_path, "Screenshot")


async def dom_file(session: AsyncSession, root: Path, step_id: uuid.UUID) -> Path:
    step = await _get_run_step(session, step_id)
    return await _existing_file(root, step.dom_path, "DOM snapshot")


async def list_downloads(session: AsyncSession, run_id: uuid.UUID) -> DownloadList:
    await get_run(session, run_id)
    rows = await session.scalars(
        select(RunDownload)
        .where(RunDownload.run_id == run_id)
        .order_by(RunDownload.step_order, RunDownload.created_at, RunDownload.id)
    )
    return DownloadList(items=[DownloadRead.model_validate(row) for row in rows])


async def download_file(
    session: AsyncSession, root: Path, run_id: uuid.UUID, file_id: uuid.UUID
) -> tuple[Path, str]:
    row = await session.get(RunDownload, file_id)
    if row is None or row.run_id != run_id:
        raise _not_found("Download")
    return await _existing_file(root, row.path, "Download"), row.filename
