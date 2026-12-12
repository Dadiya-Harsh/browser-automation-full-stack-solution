import asyncio
import uuid
from collections.abc import AsyncIterator, Iterator
from contextlib import contextmanager

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.config import Settings, get_settings
from app.db import create_engine
from app.models import Base


async def _run_admin_statement(settings: Settings, statement: str) -> None:
    """Run CREATE/DROP DATABASE, which Postgres refuses inside a transaction."""
    engine = create_engine(settings)
    try:
        async with engine.connect() as connection:
            await connection.execution_options(isolation_level="AUTOCOMMIT")
            await connection.execute(text(statement))
    finally:
        await engine.dispose()


async def _create_tables(settings: Settings) -> None:
    engine = create_engine(settings)
    try:
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
    finally:
        await engine.dispose()


@contextmanager
def _temporary_database() -> Iterator[Settings]:
    admin_settings = get_settings()
    name = f"test_{uuid.uuid4().hex[:12]}"
    asyncio.run(_run_admin_statement(admin_settings, f'CREATE DATABASE "{name}"'))
    try:
        yield admin_settings.model_copy(update={"db_name": name})
    finally:
        asyncio.run(_run_admin_statement(admin_settings, f'DROP DATABASE "{name}" WITH (FORCE)'))


@pytest.fixture(scope="session")
def scratch_settings() -> Iterator[Settings]:
    """A throwaway database with tables from the models, shared by the model tests."""
    with _temporary_database() as settings:
        asyncio.run(_create_tables(settings))
        yield settings


@pytest.fixture
def committed_database_settings() -> Iterator[Settings]:
    """A fresh database with tables for tests that commit for real, so no rollback is possible."""
    with _temporary_database() as settings:
        asyncio.run(_create_tables(settings))
        yield settings


@pytest.fixture
def empty_database_settings() -> Iterator[Settings]:
    """A throwaway database with no tables, for tests that run migrations."""
    with _temporary_database() as settings:
        yield settings


@pytest.fixture
async def session(scratch_settings: Settings) -> AsyncIterator[AsyncSession]:
    """A session inside a transaction that is rolled back, so tests don't see each other's rows."""
    engine = create_engine(scratch_settings)
    try:
        async with engine.connect() as connection:
            outer = await connection.begin()
            async with AsyncSession(
                connection, join_transaction_mode="create_savepoint", expire_on_commit=False
            ) as db_session:
                yield db_session
            await outer.rollback()
    finally:
        await engine.dispose()


@pytest.fixture
async def session_factory(
    committed_database_settings: Settings,
) -> AsyncIterator[async_sessionmaker[AsyncSession]]:
    """Sessions that commit for real, so concurrent claimers see each other's locks."""
    engine = create_engine(committed_database_settings)
    try:
        yield async_sessionmaker(engine, expire_on_commit=False)
    finally:
        await engine.dispose()
