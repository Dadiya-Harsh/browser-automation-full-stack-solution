import asyncio
import logging
import uuid
from datetime import UTC, date, datetime, time, timedelta
from pathlib import Path
from typing import Any

from fastapi import status
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError, ErrorCode
from app.core.pagination import Page, PageParams, paginate
from app.models import HealEvent, RunStep, Workflow, WorkflowStep
from app.models.enums import HealKind
from app.schemas.heals import HealDetail, HealRead, PrunedDomRead
from app.services import storage

logger = logging.getLogger(__name__)


def _not_found(what: str) -> AppError:
    return AppError(ErrorCode.NOT_FOUND, f"{what} not found", status.HTTP_404_NOT_FOUND)


def _conflict(message: str) -> AppError:
    return AppError(ErrorCode.CONFLICT, message, status.HTTP_409_CONFLICT)


def _unreadable_pruned_dom() -> AppError:
    return AppError(
        ErrorCode.INTERNAL_ERROR,
        "Pruned DOM could not be read",
        status.HTTP_500_INTERNAL_SERVER_ERROR,
    )


def _start_of_day(day: date) -> datetime:
    return datetime.combine(day, time.min, tzinfo=UTC)


async def _to_reads(session: AsyncSession, events: list[HealEvent]) -> list[HealRead]:
    if not events:
        return []
    workflow_ids = {e.workflow_id for e in events}
    step_ids = {e.step_id for e in events if e.step_id is not None}
    names = dict(
        (
            await session.execute(
                select(Workflow.id, Workflow.name).where(Workflow.id.in_(workflow_ids))
            )
        )
        .tuples()
        .all()
    )
    steps = {
        step.id: step
        for step in await session.scalars(select(WorkflowStep).where(WorkflowStep.id.in_(step_ids)))
    }
    return [_read(event, names, steps) for event in events]


def _read(
    event: HealEvent, names: dict[uuid.UUID, str], steps: dict[uuid.UUID, WorkflowStep]
) -> HealRead:
    step = steps.get(event.step_id) if event.step_id else None
    return HealRead(
        id=event.id,
        workflow_id=event.workflow_id,
        workflow_name=names[event.workflow_id],
        step_id=event.step_id,
        step_order=step.order if step else None,
        step_intent=step.intent if step else None,
        run_id=event.run_id,
        kind=event.kind,
        source=event.source,
        old_selector=event.old_selector,
        new_selector=event.new_selector,
        chosen_element=event.chosen_element,
        reason=event.reason,
        confidence=event.confidence,
        provider=event.provider,
        model=event.model,
        prompt_tokens=event.prompt_tokens,
        completion_tokens=event.completion_tokens,
        verified=event.verified,
        rejected_reason=event.rejected_reason,
        rolled_back=event.rolled_back,
        created_at=event.created_at,
    )


async def heal_read(session: AsyncSession, event: HealEvent) -> HealRead:
    (read,) = await _to_reads(session, [event])
    return read


async def list_heals(
    session: AsyncSession,
    params: PageParams,
    *,
    workflow_id: uuid.UUID | None,
    kind: HealKind | None,
    verified: bool | None,
    date_from: date | None,
    date_to: date | None,
) -> Page[HealRead]:
    if date_from is not None and date_to is not None and date_from > date_to:
        raise AppError(
            ErrorCode.VALIDATION_ERROR,
            "from must not be later than to",
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            {"field": "from"},
        )
    query = select(HealEvent)
    if workflow_id is not None:
        query = query.where(HealEvent.workflow_id == workflow_id)
    if kind is not None:
        query = query.where(HealEvent.kind == kind)
    if verified is not None:
        query = query.where(HealEvent.verified == verified)
    if date_from is not None:
        query = query.where(HealEvent.created_at >= _start_of_day(date_from))
    if date_to is not None:
        # `to` is a date, so the whole day counts.
        query = query.where(HealEvent.created_at < _start_of_day(date_to) + timedelta(days=1))
    page = await paginate(
        session, query.order_by(HealEvent.created_at.desc(), HealEvent.id), params
    )
    reads = await _to_reads(session, page.items)
    return Page(items=reads, page=page.page, page_size=page.page_size, total=page.total)


async def _get_event(session: AsyncSession, heal_id: uuid.UUID, *, lock: bool = False) -> HealEvent:
    query = select(HealEvent).where(HealEvent.id == heal_id)
    if lock:
        query = query.with_for_update()
    event = (await session.scalars(query)).first()
    if event is None:
        raise _not_found("Heal")
    return event


async def read_pruned_dom(root: Path, relative: str | None) -> PrunedDomRead:
    if not relative:
        raise _not_found("Pruned DOM")
    path = storage.resolve_path(root, relative)
    try:
        raw = await asyncio.to_thread(path.read_bytes)
    except FileNotFoundError as exc:
        logger.warning("pruned DOM file is missing on disk", extra={"path": relative})
        raise _not_found("Pruned DOM") from exc
    except OSError as exc:
        logger.error("pruned DOM file is unreadable", extra={"path": relative}, exc_info=True)
        raise _unreadable_pruned_dom() from exc
    try:
        return PrunedDomRead.model_validate_json(raw)
    except ValidationError as exc:
        # Log the location only, never the page text the file holds.
        logger.error("pruned DOM file is malformed", extra={"path": relative})
        raise _unreadable_pruned_dom() from exc


async def get_heal(session: AsyncSession, root: Path, heal_id: uuid.UUID) -> HealDetail:
    event = await _get_event(session, heal_id)
    read = await heal_read(session, event)
    pruned_path = await session.scalar(
        select(RunStep.pruned_dom_path).where(RunStep.heal_id == event.id).limit(1)
    )
    pruned = None
    if pruned_path:
        try:
            pruned = await read_pruned_dom(root, pruned_path)
        except AppError as exc:
            # The heal is still worth showing when its snapshot was cleaned up.
            if exc.status != status.HTTP_404_NOT_FOUND:
                raise
    return HealDetail(**read.model_dump(), pruned_dom=pruned)


def _restore_selector(step: WorkflowStep, old: str, new: str) -> None:
    rest = [s for s in step.fallback_selectors if s not in (old, new)]
    step.selector = old
    step.fallback_selectors = [new, *rest]


async def _rollback_selector(session: AsyncSession, event: HealEvent) -> None:
    if not event.old_selector or not event.new_selector or event.step_id is None:
        raise _conflict("This heal cannot be rolled back: its step or selectors are gone")
    step = (
        await session.scalars(
            select(WorkflowStep).where(WorkflowStep.id == event.step_id).with_for_update()
        )
    ).first()
    if step is None:
        raise _conflict("This heal cannot be rolled back: its step was deleted")
    newer = await session.scalar(
        select(HealEvent.id)
        .where(
            HealEvent.step_id == event.step_id,
            HealEvent.kind == HealKind.SELECTOR,
            HealEvent.verified.is_(True),
            HealEvent.rolled_back.is_(False),
            HealEvent.id != event.id,
            HealEvent.created_at > event.created_at,
        )
        .limit(1)
    )
    if newer is not None or step.selector != event.new_selector:
        raise _conflict("The step changed again since this heal; roll back the newer heal first")
    _restore_selector(step, event.old_selector, event.new_selector)
    # step.last_healed_at is left as is: it records when the healer last touched the step,
    # and that stays true after an undo. It is not a "currently healed" flag.


def _without_handler(handlers: list[dict[str, Any]], handler_id: uuid.UUID) -> list[dict[str, Any]]:
    return [h for h in handlers if str(h.get("id")) != str(handler_id)]


async def _rollback_modal(session: AsyncSession, event: HealEvent) -> None:
    """Remove the handler this heal saved, and mark every heal that shares it as rolled back.

    The healer reuses a handler when the same detect/close pair is already saved, so several
    heal events of one workflow can point at one handler. Removing it undoes all of them, so
    the siblings must not keep showing rolled_back=false. A handler that is already gone
    (for example evicted by the handler cap) is a 409: the heal is not marked rolled back,
    because nothing was removed by this request.
    """
    if event.modal_handler_id is None:
        raise _conflict("This heal has no popup handler to remove")
    workflow = (
        await session.scalars(
            select(Workflow).where(Workflow.id == event.workflow_id).with_for_update()
        )
    ).first()
    if workflow is None:
        raise _conflict("This heal's workflow was deleted")
    remaining = _without_handler(workflow.modal_handlers, event.modal_handler_id)
    if len(remaining) == len(workflow.modal_handlers):
        raise _conflict("This heal's popup handler was already removed")
    workflow.modal_handlers = remaining
    siblings = await session.scalars(
        select(HealEvent).where(
            HealEvent.workflow_id == event.workflow_id,
            HealEvent.modal_handler_id == event.modal_handler_id,
            HealEvent.id != event.id,
        )
    )
    for sibling in siblings:
        sibling.rolled_back = True


async def rollback_heal(session: AsyncSession, heal_id: uuid.UUID) -> HealRead:
    """Undo what the heal saved. Repeating a rollback is a no-op that returns the same heal."""
    event = await _get_event(session, heal_id, lock=True)
    if not event.rolled_back:
        if not event.verified:
            raise _conflict("This heal was rejected, so nothing was saved to roll back")
        if event.kind == HealKind.MODAL:
            await _rollback_modal(session, event)
        else:
            await _rollback_selector(session, event)
        event.rolled_back = True
        await session.commit()
        await session.refresh(event)
        logger.info("heal rolled back", extra={"heal_id": str(event.id)})
    return await heal_read(session, event)
