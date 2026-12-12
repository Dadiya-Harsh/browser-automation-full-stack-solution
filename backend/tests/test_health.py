from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncEngine, async_sessionmaker

from app import __version__
from app.config import Settings, get_settings
from app.db import create_engine
from app.engine.queue import upsert_heartbeat
from app.main import create_app
from app.models import WorkerHeartbeat

UNUSED_PORT = 1
STALE_SECONDS = 120


@pytest.fixture
async def engine(committed_database_settings: Settings) -> AsyncIterator[AsyncEngine]:
    engine = create_engine(committed_database_settings)
    yield engine
    await engine.dispose()


async def _get_health(engine: AsyncEngine) -> httpx.Response:
    app = create_app()
    app.state.engine = engine
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        return await client.get("/api/health")


async def test_health_reports_ok_when_the_database_is_up_and_a_worker_is_alive(
    engine: AsyncEngine,
) -> None:
    await upsert_heartbeat(async_sessionmaker(engine), "worker-a")

    response = await _get_health(engine)

    body = response.json()
    assert response.status_code == 200
    assert body["status"] == "ok"
    assert body["version"] == __version__
    assert body["db"] == "ok"
    assert body["worker"]["alive"] is True
    assert body["worker"]["last_heartbeat_at"] is not None


async def test_health_reports_degraded_when_no_worker_has_heartbeated(
    engine: AsyncEngine,
) -> None:
    response = await _get_health(engine)

    assert response.json()["status"] == "degraded"
    assert response.json()["worker"] == {"alive": False, "last_heartbeat_at": None}


async def test_health_reports_degraded_when_the_heartbeat_is_stale(engine: AsyncEngine) -> None:
    factory = async_sessionmaker(engine)
    await upsert_heartbeat(factory, "worker-a")
    old = datetime.now(UTC) - timedelta(seconds=STALE_SECONDS)
    async with factory() as session, session.begin():
        await session.execute(update(WorkerHeartbeat).values(last_seen_at=old))

    response = await _get_health(engine)

    assert response.json()["status"] == "degraded"
    assert response.json()["worker"]["alive"] is False


async def test_health_reports_ai_providers_as_flags_without_keys(engine: AsyncEngine) -> None:
    response = await _get_health(engine)

    providers = response.json()["ai_providers"]
    assert set(providers) == {"groq", "gemini"}
    assert all(value in {"configured", "not_configured"} for value in providers.values())
    secret = get_settings().groq_api_key.get_secret_value()
    assert not secret or secret not in response.text


async def test_health_reports_degraded_when_the_database_is_unreachable() -> None:
    settings = get_settings().model_copy(update={"db_port": UNUSED_PORT})
    broken_engine = create_engine(settings)

    try:
        response = await _get_health(broken_engine)
    finally:
        await broken_engine.dispose()

    body = response.json()
    assert response.status_code == 200
    assert body["status"] == "degraded"
    assert body["db"] == "error"
    assert body["worker"] == {"alive": False, "last_heartbeat_at": None}
