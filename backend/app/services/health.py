import logging
from datetime import UTC, datetime, timedelta
from typing import Literal

from sqlalchemy import func, select, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncEngine

from app import __version__
from app.config import Settings
from app.models import WorkerHeartbeat
from app.schemas.health import AiProviders, HealthRead, ProviderState, WorkerHealth

logger = logging.getLogger(__name__)

DbState = Literal["ok", "error"]


async def check_database(engine: AsyncEngine) -> DbState:
    try:
        async with engine.connect() as connection:
            await connection.execute(text("SELECT 1"))
    except (SQLAlchemyError, OSError):
        # Reported as "degraded" to the caller; the cause goes to the log.
        logger.error("database health check failed", exc_info=True)
        return "error"
    return "ok"


async def check_worker(engine: AsyncEngine, stale_after_seconds: float) -> WorkerHealth:
    """Alive means some worker heartbeated recently. Needs a working database."""
    async with engine.connect() as connection:
        last_seen = await connection.scalar(select(func.max(WorkerHeartbeat.last_seen_at)))
    alive = last_seen is not None and datetime.now(UTC) - last_seen < timedelta(
        seconds=stale_after_seconds
    )
    return WorkerHealth(alive=alive, last_heartbeat_at=last_seen)


def _provider_state(api_key: str, model: str) -> ProviderState:
    # Booleans only: the key itself never leaves this function.
    return "configured" if api_key and model else "not_configured"


def check_ai_providers(settings: Settings) -> AiProviders:
    return AiProviders(
        groq=_provider_state(settings.groq_api_key.get_secret_value(), settings.groq_model),
        gemini=_provider_state(settings.gemini_api_key.get_secret_value(), settings.gemini_model),
    )


async def get_health(engine: AsyncEngine, settings: Settings) -> HealthRead:
    db = await check_database(engine)
    worker = (
        await check_worker(engine, settings.worker_stale_after_seconds)
        if db == "ok"
        else WorkerHealth(alive=False, last_heartbeat_at=None)
    )
    return HealthRead(
        status="ok" if db == "ok" and worker.alive else "degraded",
        version=__version__,
        db=db,
        worker=worker,
        ai_providers=check_ai_providers(settings),
    )
