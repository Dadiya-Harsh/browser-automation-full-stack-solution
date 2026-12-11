from collections.abc import AsyncIterator
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import Connection, inspect, text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.config import Settings
from app.db import create_engine
from app.models import Base

BACKEND_DIR = Path(__file__).resolve().parents[1]
EXPECTED_TABLES = set(Base.metadata.tables)
VERSION_TABLE = "alembic_version"


def _alembic_config(connection: Connection) -> Config:
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_DIR / "migrations"))
    config.attributes["connection"] = connection
    return config


def _table_names(connection: Connection) -> set[str]:
    return set(inspect(connection).get_table_names()) - {VERSION_TABLE}


def _check_constraints(connection: Connection) -> dict[str, list[tuple[str, str]]]:
    inspector = inspect(connection)
    return {
        table: sorted(
            (c["name"] or "", c["sqltext"]) for c in inspector.get_check_constraints(table)
        )
        for table in sorted(inspector.get_table_names())
        if table != VERSION_TABLE
    }


@pytest.fixture
async def engine(empty_database_settings: Settings) -> AsyncIterator[AsyncEngine]:
    engine = create_engine(empty_database_settings)
    yield engine
    await engine.dispose()


async def test_migration_upgrades_downgrades_and_upgrades_again(engine: AsyncEngine) -> None:
    async with engine.connect() as connection:
        await connection.run_sync(lambda c: command.upgrade(_alembic_config(c), "head"))
        assert await connection.run_sync(_table_names) == EXPECTED_TABLES

        await connection.run_sync(lambda c: command.downgrade(_alembic_config(c), "base"))
        assert await connection.run_sync(_table_names) == set()

        await connection.run_sync(lambda c: command.upgrade(_alembic_config(c), "head"))
        assert await connection.run_sync(_table_names) == EXPECTED_TABLES


async def test_settings_table_is_empty_after_migrating(engine: AsyncEngine) -> None:
    async with engine.connect() as connection:
        await connection.run_sync(lambda c: command.upgrade(_alembic_config(c), "head"))

        count = await connection.scalar(text("SELECT count(*) FROM settings"))

    assert count == 0


async def test_models_and_migration_have_no_drift(engine: AsyncEngine) -> None:
    async with engine.connect() as connection:
        await connection.run_sync(lambda c: command.upgrade(_alembic_config(c), "head"))

        # Raises CommandError when autogenerate would produce any operation.
        await connection.run_sync(lambda c: command.check(_alembic_config(c)))


async def test_migration_check_constraints_match_the_models(
    engine: AsyncEngine, scratch_settings: Settings
) -> None:
    """Alembic's drift check ignores CHECK constraints, so compare them against `create_all`."""
    model_engine = create_engine(scratch_settings)
    try:
        async with engine.connect() as connection:
            await connection.run_sync(lambda c: command.upgrade(_alembic_config(c), "head"))
            migrated = await connection.run_sync(_check_constraints)
        async with model_engine.connect() as connection:
            from_models = await connection.run_sync(_check_constraints)
    finally:
        await model_engine.dispose()

    assert migrated == from_models
    assert any(constraints for constraints in migrated.values())
