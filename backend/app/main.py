import logging
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from sqlalchemy.exc import SQLAlchemyError

from app import __version__
from app.api import (
    auth,
    credentials,
    documents,
    extension,
    heals,
    health,
    internal,
    mappings,
    profiles,
    runs,
    settings,
    tokens,
    workflows,
)
from app.config import get_settings
from app.core.body_limit import BodySizeLimitMiddleware
from app.core.errors import register_error_handlers
from app.core.logging import configure_logging
from app.db import create_engine
from app.services.auth import create_login_limiter, seed_demo_user
from app.services.connect_codes import ConnectCodeStore
from app.services.crypto import CryptoError
from app.services.seed_demo import seed_demo_workflow
from app.services.seed_sandbox import seed_sandbox_workflows

logger = logging.getLogger(__name__)

API_PREFIX = "/api"
# A form scan is a few hundred KB at most; this stops a client buffering an unbounded body.
MAP_BODY_LIMIT_BYTES = 2 * 1024 * 1024
BODY_LIMITS = {("POST", f"{API_PREFIX}/extension/map"): MAP_BODY_LIMIT_BYTES}


async def _seed_demo_user(app: FastAPI) -> None:
    try:
        if await seed_demo_user(app.state.engine, get_settings()):
            logger.info("demo user created")
    except (SQLAlchemyError, OSError):
        # /health reports the database as down, so a missing database must not stop startup.
        logger.error("could not seed the demo user", exc_info=True)


async def _seed_demo_workflow(app: FastAPI) -> None:
    try:
        if await seed_demo_workflow(app.state.engine, get_settings()):
            logger.info("demo workflow created")
    except (SQLAlchemyError, OSError, CryptoError):
        logger.error("could not seed the demo workflow", exc_info=True)


async def _seed_sandbox_workflows(app: FastAPI) -> None:
    try:
        created = await seed_sandbox_workflows(app.state.engine, get_settings())
        if created:
            logger.info("sandbox workflows created", extra={"count": created})
    except (SQLAlchemyError, OSError, CryptoError):
        logger.error("could not seed the sandbox workflows", exc_info=True)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
    settings = get_settings()
    configure_logging(settings.log_level)
    app.state.engine = create_engine(settings)
    if settings.seed_demo_user:
        await _seed_demo_user(app)
        await _seed_demo_workflow(app)
        await _seed_sandbox_workflows(app)
    logger.info("backend started")
    yield
    await app.state.engine.dispose()


def create_app() -> FastAPI:
    app = FastAPI(
        title="AutoFill Agent API",
        version=__version__,
        lifespan=lifespan,
        docs_url=f"{API_PREFIX}/docs",
        openapi_url=f"{API_PREFIX}/openapi.json",
    )
    app.state.login_limiter = create_login_limiter()
    app.state.connect_codes = ConnectCodeStore()
    register_error_handlers(app)
    app.add_middleware(BodySizeLimitMiddleware, limits=BODY_LIMITS)
    app.include_router(health.router, prefix=API_PREFIX)
    app.include_router(auth.router, prefix=API_PREFIX)
    app.include_router(credentials.router, prefix=API_PREFIX)
    app.include_router(documents.router, prefix=API_PREFIX)
    app.include_router(profiles.router, prefix=API_PREFIX)
    app.include_router(workflows.router, prefix=API_PREFIX)
    app.include_router(runs.router, prefix=API_PREFIX)
    app.include_router(heals.router, prefix=API_PREFIX)
    app.include_router(tokens.router, prefix=API_PREFIX)
    app.include_router(extension.router, prefix=API_PREFIX)
    app.include_router(mappings.router, prefix=API_PREFIX)
    app.include_router(settings.router, prefix=API_PREFIX)
    app.include_router(internal.router, prefix=API_PREFIX)
    return app


app = create_app()
