from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine

from app.config import Settings


def create_engine(settings: Settings) -> AsyncEngine:
    # pool_pre_ping drops connections Postgres closed while the app was idle.
    return create_async_engine(settings.database_url, pool_pre_ping=True)
