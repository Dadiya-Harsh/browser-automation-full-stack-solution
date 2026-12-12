import logging
import uuid
from typing import Any

from fastapi import status
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError, ErrorCode
from app.core.pagination import Page, PageParams, paginate
from app.models import Credential, Profile, Run, Workflow, WorkflowStep
from app.models.enums import RunStatus, RunTrigger
from app.schemas.workflows import (
    LastRun,
    StepInput,
    StepRead,
    StepsRead,
    StepsReplace,
    WorkflowCreate,
    WorkflowDetail,
    WorkflowDuplicate,
    WorkflowRead,
    WorkflowRunRequest,
    WorkflowRunResponse,
    WorkflowUpdate,
)

logger = logging.getLogger(__name__)

ACTIVE_RUN_STATUSES = (RunStatus.RUNNING, RunStatus.PAUSED)
COPY_SUFFIX = " (copy)"
MAX_NAME_LENGTH = 255
HTTP_UNPROCESSABLE = 422
CLEARABLE_FIELDS = frozenset({"description", "credential_id", "profile_id", "schedule_cron"})


def _not_found() -> AppError:
    return AppError(ErrorCode.NOT_FOUND, "Workflow not found", status.HTTP_404_NOT_FOUND)


def _invalid(message: str, field: str) -> AppError:
    return AppError(
        ErrorCode.VALIDATION_ERROR,
        message,
        HTTP_UNPROCESSABLE,
        {"field": field},
    )


def _conflict(message: str) -> AppError:
    return AppError(ErrorCode.CONFLICT, message, status.HTTP_409_CONFLICT)


def _escape_like(text: str) -> str:
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


async def _require_exists(
    session: AsyncSession, model: type[Credential] | type[Profile], row_id: uuid.UUID, field: str
) -> None:
    if await session.get(model, row_id) is None:
        raise _invalid(f"{field}: {model.__name__.lower()} {row_id} does not exist", field)


async def _require_links(
    session: AsyncSession, credential_id: uuid.UUID | None, profile_id: uuid.UUID | None
) -> None:
    if credential_id is not None:
        await _require_exists(session, Credential, credential_id, "credential_id")
    if profile_id is not None:
        await _require_exists(session, Profile, profile_id, "profile_id")


def _require_credential_for_steps(has_credential: bool, steps: list[StepInput]) -> None:
    if has_credential:
        return
    for index, step in enumerate(steps):
        if step.uses_credential():
            raise _invalid(
                f"steps.{index}: a credential template needs a credential linked to the workflow",
                f"steps.{index}",
            )


async def _require_not_running(session: AsyncSession, workflow_id: uuid.UUID) -> None:
    active = await session.scalar(
        select(func.count())
        .select_from(Run)
        .where(Run.workflow_id == workflow_id, Run.status.in_(ACTIVE_RUN_STATUSES))
    )
    if active:
        raise _conflict("Workflow has a run that is running or paused")


async def _last_runs(
    session: AsyncSession, workflow_ids: list[uuid.UUID]
) -> dict[uuid.UUID, LastRun]:
    if not workflow_ids:
        return {}
    rows = await session.scalars(
        select(Run)
        .where(Run.workflow_id.in_(workflow_ids))
        .order_by(Run.workflow_id, Run.queued_at.desc(), Run.id)
        .distinct(Run.workflow_id)
    )
    return {
        run.workflow_id: LastRun(id=run.id, status=run.status, started_at=run.started_at)
        for run in rows
        if run.workflow_id is not None
    }


async def _step_counts(
    session: AsyncSession, workflow_ids: list[uuid.UUID]
) -> dict[uuid.UUID, int]:
    if not workflow_ids:
        return {}
    rows = await session.execute(
        select(WorkflowStep.workflow_id, func.count())
        .where(WorkflowStep.workflow_id.in_(workflow_ids))
        .group_by(WorkflowStep.workflow_id)
    )
    return {workflow_id: count for workflow_id, count in rows}


async def _to_reads(session: AsyncSession, workflows: list[Workflow]) -> list[WorkflowRead]:
    ids = [workflow.id for workflow in workflows]
    last_runs = await _last_runs(session, ids)
    counts = await _step_counts(session, ids)
    return [
        WorkflowRead(
            id=w.id,
            name=w.name,
            description=w.description,
            start_url=w.start_url,
            credential_id=w.credential_id,
            profile_id=w.profile_id,
            schedule_cron=w.schedule_cron,
            is_active=w.is_active,
            breaker_tripped=w.breaker_tripped,
            headed=w.headed,
            modal_handlers=w.modal_handlers,
            last_run=last_runs.get(w.id),
            step_count=counts.get(w.id, 0),
            created_at=w.created_at,
            updated_at=w.updated_at,
        )
        for w in workflows
    ]


async def _list_steps(session: AsyncSession, workflow_id: uuid.UUID) -> list[WorkflowStep]:
    rows = await session.scalars(
        select(WorkflowStep)
        .where(WorkflowStep.workflow_id == workflow_id)
        .order_by(WorkflowStep.order)
    )
    return list(rows)


async def to_detail(session: AsyncSession, workflow: Workflow) -> WorkflowDetail:
    (read,) = await _to_reads(session, [workflow])
    steps = [StepRead.model_validate(step) for step in await _list_steps(session, workflow.id)]
    return WorkflowDetail(**read.model_dump(), steps=steps)


async def get_workflow(session: AsyncSession, workflow_id: uuid.UUID) -> Workflow:
    workflow = await session.get(Workflow, workflow_id)
    if workflow is None:
        raise _not_found()
    return workflow


async def list_workflows(
    session: AsyncSession, params: PageParams, q: str | None, is_active: bool | None
) -> Page[WorkflowRead]:
    query = select(Workflow)
    if q:
        query = query.where(Workflow.name.ilike(f"%{_escape_like(q)}%", escape="\\"))
    if is_active is not None:
        query = query.where(Workflow.is_active == is_active)
    page = await paginate(session, query.order_by(Workflow.created_at.desc(), Workflow.id), params)
    return Page(
        items=await _to_reads(session, page.items),
        page=page.page,
        page_size=page.page_size,
        total=page.total,
    )


def _new_step(workflow_id: uuid.UUID, step: StepInput) -> WorkflowStep:
    return WorkflowStep(workflow_id=workflow_id, **_step_values(step))


def _step_values(step: StepInput) -> dict[str, Any]:
    return step.model_dump(exclude={"id"}, mode="python") | {"action": step.action}


async def create_workflow(session: AsyncSession, body: WorkflowCreate) -> WorkflowDetail:
    await _require_links(session, body.credential_id, body.profile_id)
    _require_credential_for_steps(body.credential_id is not None, body.steps)
    workflow = Workflow(
        **body.model_dump(exclude={"steps"}),
    )
    session.add(workflow)
    await session.flush()
    session.add_all(_new_step(workflow.id, step) for step in body.steps)
    await session.commit()
    logger.info("workflow created", extra={"workflow_id": str(workflow.id)})
    return await to_detail(session, workflow)


async def update_workflow(
    session: AsyncSession, workflow_id: uuid.UUID, body: WorkflowUpdate
) -> WorkflowRead:
    workflow = await get_workflow(session, workflow_id)
    changes = body.model_dump(exclude_unset=True)
    await _require_links(session, changes.get("credential_id"), changes.get("profile_id"))
    if "credential_id" in changes and changes["credential_id"] is None:
        await _require_no_credential_templates(session, workflow_id)
    for field, value in changes.items():
        setattr(workflow, field, value)
    await session.commit()
    await session.refresh(workflow)
    logger.info("workflow updated", extra={"workflow_id": str(workflow.id)})
    return (await _to_reads(session, [workflow]))[0]


async def _require_no_credential_templates(session: AsyncSession, workflow_id: uuid.UUID) -> None:
    for step in await _list_steps(session, workflow_id):
        candidate = StepInput.model_construct(
            value_template=step.value_template, options=step.options
        )
        if candidate.uses_credential():
            raise _invalid("credential_id: steps still use credential templates", "credential_id")


async def delete_workflow(session: AsyncSession, workflow_id: uuid.UUID) -> None:
    workflow = await get_workflow(session, workflow_id)
    await _require_not_running(session, workflow_id)
    await session.delete(workflow)
    await session.commit()
    logger.info("workflow deleted", extra={"workflow_id": str(workflow_id)})


async def replace_steps(
    session: AsyncSession, workflow_id: uuid.UUID, body: StepsReplace
) -> StepsRead:
    workflow = await get_workflow(session, workflow_id)
    await _require_not_running(session, workflow_id)
    _require_credential_for_steps(workflow.credential_id is not None, body.steps)
    existing = {step.id: step for step in await _list_steps(session, workflow_id)}
    for index, step in enumerate(body.steps):
        if step.id is not None and step.id not in existing:
            raise _invalid(f"steps.{index}.id: step does not belong to this workflow", "steps")
    kept = {step.id for step in body.steps if step.id is not None}
    stale = [step_id for step_id in existing if step_id not in kept]
    if stale:
        await session.execute(delete(WorkflowStep).where(WorkflowStep.id.in_(stale)))
    for step in body.steps:
        if step.id is None:
            session.add(_new_step(workflow_id, step))
        else:
            for field, value in _step_values(step).items():
                setattr(existing[step.id], field, value)
    await session.commit()
    logger.info("workflow steps replaced", extra={"workflow_id": str(workflow_id)})
    steps = await _list_steps(session, workflow_id)
    return StepsRead(steps=[StepRead.model_validate(step) for step in steps])


async def duplicate_workflow(
    session: AsyncSession, workflow_id: uuid.UUID, body: WorkflowDuplicate
) -> WorkflowDetail:
    source = await get_workflow(session, workflow_id)
    name = body.name or f"{source.name[: MAX_NAME_LENGTH - len(COPY_SUFFIX)]}{COPY_SUFFIX}"
    copy = Workflow(
        name=name,
        description=source.description,
        start_url=source.start_url,
        credential_id=source.credential_id,
        profile_id=source.profile_id,
        schedule_cron=None,
        headed=source.headed,
        is_active=source.is_active,
    )
    session.add(copy)
    await session.flush()
    for step in await _list_steps(session, workflow_id):
        session.add(
            WorkflowStep(
                workflow_id=copy.id,
                order=step.order,
                action=step.action,
                selector=step.selector,
                fallback_selectors=list(step.fallback_selectors),
                value_template=step.value_template,
                intent=step.intent,
                frame_selector=step.frame_selector,
                timeout_ms=step.timeout_ms,
                requires_approval=step.requires_approval,
                options=dict(step.options),
            )
        )
    await session.commit()
    logger.info(
        "workflow duplicated",
        extra={"workflow_id": str(copy.id), "source_workflow_id": str(workflow_id)},
    )
    return await to_detail(session, copy)


async def queue_run(
    session: AsyncSession, workflow_id: uuid.UUID, body: WorkflowRunRequest
) -> WorkflowRunResponse:
    workflow = await get_workflow(session, workflow_id)
    # Check the breaker first: tripping it also deactivates the workflow, and "not active"
    # would hide the real reason.
    if workflow.breaker_tripped:
        raise _conflict("Workflow circuit breaker is tripped; reset it first")
    if not workflow.is_active:
        raise _conflict("Workflow is not active")
    profile_id = body.profile_id or workflow.profile_id
    if body.profile_id is not None:
        await _require_exists(session, Profile, body.profile_id, "profile_id")
    run = Run(
        workflow_id=workflow.id,
        workflow_name=workflow.name,
        status=RunStatus.QUEUED,
        trigger=RunTrigger.MANUAL,
        profile_id=profile_id,
        headed=body.headed,
    )
    session.add(run)
    await session.commit()
    logger.info("run queued", extra={"workflow_id": str(workflow.id), "run_id": str(run.id)})
    return WorkflowRunResponse(run_id=run.id, status=run.status)


async def reset_breaker(session: AsyncSession, workflow_id: uuid.UUID) -> WorkflowRead:
    workflow = await get_workflow(session, workflow_id)
    workflow.breaker_tripped = False
    workflow.is_active = True
    for step in await _list_steps(session, workflow_id):
        step.consecutive_failures = 0
    await session.commit()
    await session.refresh(workflow)
    logger.info("workflow breaker reset", extra={"workflow_id": str(workflow_id)})
    return (await _to_reads(session, [workflow]))[0]
