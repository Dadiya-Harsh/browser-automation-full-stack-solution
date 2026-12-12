"""Row builders shared by the worker tests."""

from datetime import UTC, datetime, timedelta

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.models import Credential, Run, WorkerHeartbeat, Workflow, WorkflowStep
from app.models.enums import RunStatus, StepAction


async def add_workflow(
    factory: async_sessionmaker[AsyncSession],
    *,
    steps: int = 2,
    credential: Credential | None = None,
    schedule_cron: str | None = None,
    is_active: bool = True,
) -> Workflow:
    async with factory() as session, session.begin():
        if credential is not None:
            session.add(credential)
            await session.flush()
        workflow = Workflow(
            name="Demo",
            start_url="http://portal.test",
            credential_id=credential.id if credential else None,
            schedule_cron=schedule_cron,
            is_active=is_active,
        )
        session.add(workflow)
        await session.flush()
        for order in range(1, steps + 1):
            session.add(
                WorkflowStep(
                    workflow_id=workflow.id,
                    order=order,
                    action=StepAction.CLICK,
                    selector="#go",
                    intent=f"step {order}",
                )
            )
    return workflow


def make_credential() -> Credential:
    return Credential(
        name="Portal",
        site_url="http://portal.test",
        username="user",
        password_encrypted="ciphertext",
    )


async def add_run(
    factory: async_sessionmaker[AsyncSession],
    workflow: Workflow | None = None,
    *,
    status: RunStatus = RunStatus.QUEUED,
    worker_id: str | None = None,
    queued_offset_seconds: int = 0,
    headed: bool | None = None,
) -> Run:
    async with factory() as session, session.begin():
        run = Run(
            workflow_id=workflow.id if workflow else None,
            workflow_name=workflow.name if workflow else "Gone",
            status=status,
            worker_id=worker_id,
            headed=headed,
            queued_at=datetime.now(UTC) + timedelta(seconds=queued_offset_seconds),
        )
        session.add(run)
    return run


async def add_heartbeat(
    factory: async_sessionmaker[AsyncSession], worker_id: str, age_seconds: float
) -> None:
    async with factory() as session, session.begin():
        session.add(
            WorkerHeartbeat(
                worker_id=worker_id,
                last_seen_at=datetime.now(UTC) - timedelta(seconds=age_seconds),
            )
        )
