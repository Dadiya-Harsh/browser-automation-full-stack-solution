"""Alembic environment. The database URL comes from app settings, like the rest of the backend."""

import asyncio

from alembic import context
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import AsyncEngine

from app.config import get_settings
from app.db import create_engine
from app.models import Base

config = context.config
target_metadata = Base.metadata


def _configure_and_run(connection: Connection) -> None:
    context.configure(
        connection=connection,
        target_metadata=target_metadata,
        compare_type=True,
        compare_server_default=True,
    )
    with context.begin_transaction():
        context.run_migrations()


async def _run_with_engine(engine: AsyncEngine) -> None:
    try:
        async with engine.connect() as connection:
            await connection.run_sync(_configure_and_run)
    finally:
        await engine.dispose()


def run_migrations_online() -> None:
    # Tests pass an open connection so they can migrate a scratch database.
    existing: Connection | None = config.attributes.get("connection")
    if existing is not None:
        _configure_and_run(existing)
        return
    asyncio.run(_run_with_engine(create_engine(get_settings())))


run_migrations_online()
