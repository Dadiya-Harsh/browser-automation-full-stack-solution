import logging
from collections.abc import AsyncIterator
from pathlib import Path

import pytest
from pydantic import SecretStr
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncEngine, async_sessionmaker

from app.config import Settings
from app.db import create_engine
from app.models import Credential, Workflow, WorkflowStep
from app.services import crypto
from app.services.seed_demo import WORKFLOW_NAME, demo_steps, seed_demo_workflow
from tests import portal_helpers as ph

PORTAL_USER = "seed-test-user"
PORTAL_PW = "seed-test-pw-1"

# Every workflow column except the one the seed is allowed to change.
OTHER_COLUMNS = (
    "id",
    "name",
    "description",
    "start_url",
    "credential_id",
    "profile_id",
    "is_active",
    "breaker_tripped",
    "schedule_cron",
    "modal_handlers",
)


@pytest.fixture
async def engine(committed_database_settings: Settings) -> AsyncIterator[AsyncEngine]:
    created = create_engine(committed_database_settings)
    try:
        yield created
    finally:
        await created.dispose()


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return ph.portal_settings(tmp_path).model_copy(
        update={"portal_username": PORTAL_USER, "portal_password": SecretStr(PORTAL_PW)}
    )


async def _workflow(engine: AsyncEngine) -> Workflow:
    async with async_sessionmaker(engine, expire_on_commit=False)() as session:
        return (await session.scalars(select(Workflow).where(Workflow.name == WORKFLOW_NAME))).one()


def _snapshot(workflow: Workflow) -> dict[str, object]:
    return {column: getattr(workflow, column) for column in OTHER_COLUMNS}


async def test_a_fresh_seed_creates_a_headed_demo_workflow(
    engine: AsyncEngine, settings: Settings
) -> None:
    assert await seed_demo_workflow(engine, settings) is True

    assert (await _workflow(engine)).headed is True


async def test_seeding_flips_an_old_headless_demo_workflow_and_leaves_the_rest(
    engine: AsyncEngine, settings: Settings
) -> None:
    await seed_demo_workflow(engine, settings)
    async with async_sessionmaker(engine)() as session, session.begin():
        await session.execute(
            update(Workflow)
            .where(Workflow.name == WORKFLOW_NAME)
            .values(headed=False, description="edited by the user")
        )
    before = _snapshot(await _workflow(engine))

    assert await seed_demo_workflow(engine, settings) is False

    after = await _workflow(engine)
    assert after.headed is True
    assert _snapshot(after) == before
    async with async_sessionmaker(engine)() as session:
        steps = (await session.scalars(select(WorkflowStep))).all()
    assert len(steps) == len(demo_steps())


async def test_seeding_twice_changes_nothing(engine: AsyncEngine, settings: Settings) -> None:
    await seed_demo_workflow(engine, settings)
    first = await _workflow(engine)

    assert await seed_demo_workflow(engine, settings) is False

    second = await _workflow(engine)
    assert (second.headed, _snapshot(second)) == (first.headed, _snapshot(first))


async def test_the_credential_is_created_from_settings(
    engine: AsyncEngine, settings: Settings
) -> None:
    await seed_demo_workflow(engine, settings)

    async with async_sessionmaker(engine)() as session:
        credential = (await session.scalars(select(Credential))).one()
    assert credential.username == PORTAL_USER
    assert crypto.decrypt(credential.password_encrypted, settings) == PORTAL_PW


@pytest.mark.parametrize("blank", [{"portal_password": SecretStr("")}, {"portal_username": ""}])
async def test_seed_is_skipped_when_a_portal_value_is_empty(
    engine: AsyncEngine,
    settings: Settings,
    caplog: pytest.LogCaptureFixture,
    blank: dict[str, object],
) -> None:
    with caplog.at_level(logging.WARNING):
        assert await seed_demo_workflow(engine, settings.model_copy(update=blank)) is False

    async with async_sessionmaker(engine)() as session:
        assert (await session.scalars(select(Workflow))).all() == []
    assert "PORTAL_USERNAME" in caplog.text
    assert PORTAL_PW not in caplog.text


async def test_seeding_never_logs_the_portal_password(
    engine: AsyncEngine, settings: Settings, caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level(logging.DEBUG):
        await seed_demo_workflow(engine, settings)

    assert PORTAL_PW not in caplog.text
