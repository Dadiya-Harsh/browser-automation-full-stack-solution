from collections.abc import AsyncIterator

import httpx
import pytest
from sqlalchemy.ext.asyncio import AsyncEngine

from app import __version__
from app.config import get_settings
from app.db import create_engine
from app.main import create_app

UNUSED_PORT = 1


@pytest.fixture
async def engine() -> AsyncIterator[AsyncEngine]:
    engine = create_engine(get_settings())
    yield engine
    await engine.dispose()


async def _get_health(engine: AsyncEngine) -> httpx.Response:
    app = create_app()
    app.state.engine = engine
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        return await client.get("/api/health")


async def test_health_reports_ok_when_the_database_is_reachable(engine: AsyncEngine) -> None:
    response = await _get_health(engine)

    assert response.status_code == 200
    assert response.json() == {"status": "ok", "version": __version__, "db": "ok"}


async def test_health_reports_degraded_when_the_database_is_unreachable() -> None:
    settings = get_settings().model_copy(update={"db_port": UNUSED_PORT})
    broken_engine = create_engine(settings)

    try:
        response = await _get_health(broken_engine)
    finally:
        await broken_engine.dispose()

    assert response.status_code == 200
    assert response.json() == {"status": "degraded", "version": __version__, "db": "error"}
