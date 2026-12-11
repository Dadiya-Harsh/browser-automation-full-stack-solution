from typing import Annotated

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncEngine

from app.api.deps import get_engine
from app.schemas.health import HealthRead
from app.services.health import get_health

router = APIRouter(tags=["health"])


@router.get("/health", response_model=HealthRead, status_code=200)
async def read_health(engine: Annotated[AsyncEngine, Depends(get_engine)]) -> HealthRead:
    return await get_health(engine)
