import logging
from collections.abc import AsyncIterator
from pathlib import Path

import pytest
from pydantic import SecretStr
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncEngine, async_sessionmaker

from app.config import Settings
from app.db import create_engine
from app.models import Credential, Profile, Workflow, WorkflowStep
from app.schemas.workflows import StepInput
from app.services import crypto
from app.services.seed_sandbox import (
    internet_specs,
    juice_shop_spec,
    saucedemo_specs,
    seed_sandbox_workflows,
)
from tests import portal_helpers as ph

SAUCE_PW = "sandbox-test-sauce-pw"
JUICE_EMAIL = "shopper@sandbox.test"
JUICE_PW = "sandbox-test-juice-pw"
INTERNET_COUNT = 5
TOTAL_WORKFLOWS = INTERNET_COUNT + 2 + 1
TOTAL_CREDENTIALS = 3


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
        update={
            "saucedemo_password": SecretStr(SAUCE_PW),
            "juiceshop_email": JUICE_EMAIL,
            "juiceshop_password": SecretStr(JUICE_PW),
        }
    )


async def _count(engine: AsyncEngine, model: type) -> int:
    async with async_sessionmaker(engine)() as session:
        return await session.scalar(select(func.count()).select_from(model)) or 0


async def _names(engine: AsyncEngine) -> set[str]:
    async with async_sessionmaker(engine)() as session:
        return set((await session.scalars(select(Workflow.name))).all())


async def test_seeding_creates_every_workflow_and_credential_once(
    engine: AsyncEngine, settings: Settings
) -> None:
    assert await seed_sandbox_workflows(engine, settings) == TOTAL_WORKFLOWS

    expected = {s.name for s in [*internet_specs(), *saucedemo_specs(), juice_shop_spec()]}
    assert await _names(engine) == expected
    assert await _count(engine, Credential) == TOTAL_CREDENTIALS
    assert await _count(engine, Profile) == 1


async def test_a_second_seed_creates_nothing(engine: AsyncEngine, settings: Settings) -> None:
    await seed_sandbox_workflows(engine, settings)
    steps = await _count(engine, WorkflowStep)

    assert await seed_sandbox_workflows(engine, settings) == 0

    assert await _count(engine, Workflow) == TOTAL_WORKFLOWS
    assert await _count(engine, Credential) == TOTAL_CREDENTIALS
    assert await _count(engine, Profile) == 1
    assert await _count(engine, WorkflowStep) == steps


async def test_credentials_are_encrypted_and_decrypt_to_the_settings(
    engine: AsyncEngine, settings: Settings
) -> None:
    await seed_sandbox_workflows(engine, settings)

    async with async_sessionmaker(engine)() as session:
        credentials = {c.name: c for c in (await session.scalars(select(Credential))).all()}
    sauce = credentials["SauceDemo standard_user"]
    assert credentials["SauceDemo problem_user"].username == "problem_user"
    assert sauce.site_url == "https://www.saucedemo.com"
    juice = credentials["Juice Shop (local)"]
    assert (juice.username, juice.site_url) == (JUICE_EMAIL, "http://juice-shop:3000")
    for stored, plain in ((sauce, SAUCE_PW), (juice, JUICE_PW)):
        assert plain not in stored.password_encrypted
        assert crypto.decrypt(stored.password_encrypted, settings) == plain


async def test_each_workflow_uses_the_right_credential(
    engine: AsyncEngine, settings: Settings
) -> None:
    await seed_sandbox_workflows(engine, settings)

    async with async_sessionmaker(engine)() as session:
        rows = (
            await session.execute(
                select(Workflow.name, Credential.username).join(
                    Credential, Workflow.credential_id == Credential.id
                )
            )
        ).all()
    assert dict(rows) == {
        "SauceDemo checkout": "standard_user",
        "SauceDemo checkout (problem_user)": "problem_user",
        "Juice Shop feedback": JUICE_EMAIL,
    }


async def test_missing_saucedemo_password_skips_only_saucedemo(
    engine: AsyncEngine, settings: Settings, caplog: pytest.LogCaptureFixture
) -> None:
    blank = settings.model_copy(update={"saucedemo_password": SecretStr("")})
    with caplog.at_level(logging.WARNING):
        assert await seed_sandbox_workflows(engine, blank) == INTERNET_COUNT + 1

    assert not {n for n in await _names(engine) if n.startswith("SauceDemo")}
    assert "SAUCEDEMO_PASSWORD" in caplog.text


@pytest.mark.parametrize("blank", [{"juiceshop_email": ""}, {"juiceshop_password": SecretStr("")}])
async def test_missing_juice_shop_value_skips_only_juice_shop(
    engine: AsyncEngine, settings: Settings, blank: dict[str, object]
) -> None:
    assert await seed_sandbox_workflows(engine, settings.model_copy(update=blank)) == (
        TOTAL_WORKFLOWS - 1
    )

    assert "Juice Shop feedback" not in await _names(engine)


async def test_empty_fernet_key_skips_credentialed_targets(
    engine: AsyncEngine, settings: Settings, caplog: pytest.LogCaptureFixture
) -> None:
    no_key = settings.model_copy(update={"fernet_key": SecretStr("")})
    with caplog.at_level(logging.WARNING):
        assert await seed_sandbox_workflows(engine, no_key) == INTERNET_COUNT

    assert await _count(engine, Credential) == 0
    assert "FERNET_KEY" in caplog.text


async def test_seeding_never_logs_a_secret(
    engine: AsyncEngine, settings: Settings, caplog: pytest.LogCaptureFixture
) -> None:
    blank = settings.model_copy(update={"juiceshop_password": SecretStr("")})
    with caplog.at_level(logging.DEBUG):
        await seed_sandbox_workflows(engine, settings)
        await seed_sandbox_workflows(engine, blank)

    assert SAUCE_PW not in caplog.text
    assert JUICE_PW not in caplog.text


async def test_stored_steps_validate_and_never_hold_a_password(
    engine: AsyncEngine, settings: Settings
) -> None:
    await seed_sandbox_workflows(engine, settings)

    async with async_sessionmaker(engine)() as session:
        steps = (await session.scalars(select(WorkflowStep))).all()
    assert steps
    for step in steps:
        validated = StepInput.model_validate(
            {
                "order": step.order,
                "action": step.action,
                "selector": step.selector,
                "fallback_selectors": step.fallback_selectors,
                "value_template": step.value_template,
                "intent": step.intent,
                "timeout_ms": step.timeout_ms,
                "options": step.options,
            }
        )
        assert SAUCE_PW not in validated.model_dump_json()
        assert JUICE_PW not in validated.model_dump_json()


def test_every_spec_step_list_validates_with_unique_orders() -> None:
    for spec in [*internet_specs(), *saucedemo_specs(), juice_shop_spec()]:
        orders = [step.order for step in spec.steps]
        assert orders == list(range(1, len(orders) + 1)), spec.name
        assert all(isinstance(step, StepInput) for step in spec.steps)
