import pytest
from sqlalchemy import func, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import HealEvent, Run, RunDownload, RunStep, Workflow, WorkflowStep
from app.models.enums import (
    HealKind,
    HealSource,
    RunStatus,
    RunTrigger,
    StepAction,
    StepStatus,
)


async def _workflow(session: AsyncSession) -> Workflow:
    workflow = Workflow(name="Add candidate", start_url="http://mock-portal/login")
    session.add(workflow)
    await session.flush()
    return workflow


async def _step(session: AsyncSession, workflow: Workflow, order: int = 1) -> WorkflowStep:
    step = WorkflowStep(
        workflow_id=workflow.id, order=order, action=StepAction.CLICK, intent="Submit button"
    )
    session.add(step)
    await session.flush()
    return step


async def _run(session: AsyncSession, workflow: Workflow) -> Run:
    run = Run(workflow_id=workflow.id, workflow_name=workflow.name)
    session.add(run)
    await session.flush()
    return run


async def _count(session: AsyncSession, table: str) -> int:
    count = await session.scalar(text(f"SELECT count(*) FROM {table}"))
    return int(count or 0)


async def test_workflow_defaults(session: AsyncSession) -> None:
    workflow = await _workflow(session)
    await session.refresh(workflow)

    assert workflow.is_active is True
    assert workflow.breaker_tripped is False
    assert workflow.headed is False
    assert workflow.modal_handlers == []
    assert workflow.credential_id is None


async def test_step_defaults(session: AsyncSession) -> None:
    step = await _step(session, await _workflow(session))
    await session.refresh(step)

    assert step.action is StepAction.CLICK
    assert step.fallback_selectors == []
    assert step.options == {}
    assert step.timeout_ms == 8000
    assert step.requires_approval is False
    assert step.consecutive_failures == 0


async def test_step_order_is_unique_within_a_workflow(session: AsyncSession) -> None:
    workflow = await _workflow(session)
    await _step(session, workflow, order=1)
    session.add(
        WorkflowStep(workflow_id=workflow.id, order=1, action=StepAction.FILL, intent="Email field")
    )

    with pytest.raises(IntegrityError, match="uq_workflow_steps_workflow_id_order"):
        await session.execute(text("SET CONSTRAINTS ALL IMMEDIATE"))
        await session.flush()


async def test_two_steps_can_swap_order_in_one_transaction(session: AsyncSession) -> None:
    workflow = await _workflow(session)
    first, second = await _step(session, workflow, 1), await _step(session, workflow, 2)

    first.order, second.order = 2, 1
    await session.flush()
    await session.execute(text("SET CONSTRAINTS ALL IMMEDIATE"))

    orders = (await session.scalars(select(WorkflowStep.order).order_by(WorkflowStep.order))).all()
    assert orders == [1, 2]


async def test_database_rejects_a_step_order_below_one(session: AsyncSession) -> None:
    workflow = await _workflow(session)
    session.add(
        WorkflowStep(workflow_id=workflow.id, order=0, action=StepAction.GOTO, intent="Open")
    )

    with pytest.raises(IntegrityError, match="ck_workflow_steps_order_positive"):
        await session.flush()


async def test_database_rejects_an_unknown_step_action(session: AsyncSession) -> None:
    workflow = await _workflow(session)
    statement = text(
        'INSERT INTO workflow_steps (workflow_id, "order", action, intent) '
        "VALUES (:workflow_id, 1, 'teleport', 'x')"
    )

    with pytest.raises(IntegrityError, match="ck_workflow_steps_action"):
        await session.execute(statement, {"workflow_id": workflow.id})


async def test_deleting_a_workflow_deletes_its_steps_and_heals(session: AsyncSession) -> None:
    workflow = await _workflow(session)
    step = await _step(session, workflow)
    session.add(
        HealEvent(
            workflow_id=workflow.id,
            step_id=step.id,
            kind=HealKind.SELECTOR,
            source=HealSource.AI,
            verified=True,
        )
    )
    await session.flush()

    await session.execute(text("DELETE FROM workflows"))

    assert await _count(session, "workflow_steps") == 0
    assert await _count(session, "heal_events") == 0


async def test_run_defaults(session: AsyncSession) -> None:
    run = await _run(session, await _workflow(session))
    await session.refresh(run)

    assert run.status is RunStatus.QUEUED
    assert run.trigger is RunTrigger.MANUAL
    assert run.ai_calls == 0
    assert run.takeover_active is False
    assert run.queued_at.tzinfo is not None
    assert run.started_at is None


async def test_run_history_survives_deleting_its_workflow(session: AsyncSession) -> None:
    run = await _run(session, await _workflow(session))

    await session.execute(text("DELETE FROM workflows"))
    session.expunge_all()

    kept = await session.get(Run, run.id)
    assert kept is not None
    assert kept.workflow_id is None
    assert kept.workflow_name == "Add candidate"


async def test_database_rejects_an_unknown_run_status(session: AsyncSession) -> None:
    statement = text("INSERT INTO runs (workflow_name, status) VALUES ('w', 'exploded')")

    with pytest.raises(IntegrityError, match="ck_runs_status"):
        await session.execute(statement)


async def test_run_step_order_is_unique_within_a_run(session: AsyncSession) -> None:
    run = await _run(session, await _workflow(session))
    for _ in range(2):
        session.add(RunStep(run_id=run.id, step_order=1, action=StepAction.CLICK))

    with pytest.raises(IntegrityError, match="uq_run_steps_run_id_step_order"):
        await session.flush()


async def test_run_step_defaults_and_cascade_with_its_run(session: AsyncSession) -> None:
    run = await _run(session, await _workflow(session))
    run_step = RunStep(run_id=run.id, step_order=1, action=StepAction.CLICK)
    session.add(run_step)
    session.add(RunDownload(run_id=run.id, step_order=1, filename="a.csv", path="/p", size_bytes=1))
    await session.flush()
    await session.refresh(run_step)

    assert run_step.status is StepStatus.PENDING
    assert run_step.attempts == []

    await session.execute(text("DELETE FROM runs"))

    assert await _count(session, "run_steps") == 0
    assert await _count(session, "run_downloads") == 0


async def test_deleting_a_heal_keeps_the_run_step(session: AsyncSession) -> None:
    workflow = await _workflow(session)
    run = await _run(session, workflow)
    heal = HealEvent(
        workflow_id=workflow.id,
        run_id=run.id,
        kind=HealKind.MODAL,
        source=HealSource.AI,
        verified=True,
    )
    session.add(heal)
    await session.flush()
    session.add(RunStep(run_id=run.id, step_order=1, action=StepAction.CLICK, heal_id=heal.id))
    await session.flush()

    await session.execute(text("DELETE FROM heal_events"))
    session.expunge_all()

    run_step = await session.scalar(select(RunStep))
    assert run_step is not None
    assert run_step.heal_id is None


async def test_heal_confidence_must_be_between_zero_and_one(session: AsyncSession) -> None:
    workflow = await _workflow(session)
    session.add(
        HealEvent(
            workflow_id=workflow.id,
            kind=HealKind.SELECTOR,
            source=HealSource.AI,
            verified=False,
            confidence=1.5,
        )
    )

    with pytest.raises(IntegrityError, match="ck_heal_events_confidence_range"):
        await session.flush()


async def test_heal_round_trip_keeps_rejected_answers(session: AsyncSession) -> None:
    workflow = await _workflow(session)
    heal = HealEvent(
        workflow_id=workflow.id,
        kind=HealKind.SELECTOR,
        source=HealSource.AI,
        old_selector="button#submit",
        verified=False,
        rejected_reason="matched 3 elements",
        confidence=0.4,
    )
    session.add(heal)
    await session.flush()
    session.expunge_all()

    loaded = await session.get(HealEvent, heal.id)

    assert loaded is not None
    assert loaded.kind is HealKind.SELECTOR
    assert loaded.rolled_back is False
    assert loaded.rejected_reason == "matched 3 elements"
    assert await session.scalar(select(func.count()).select_from(HealEvent)) == 1
