import logging
from typing import Literal

from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncEngine

from app import __version__
from app.schemas.health import HealthRead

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


async def get_health(engine: AsyncEngine) -> HealthRead:
    db = await check_database(engine)
    return HealthRead(
        status="ok" if db == "ok" else "degraded",
        version=__version__,
        db=db,
    )
