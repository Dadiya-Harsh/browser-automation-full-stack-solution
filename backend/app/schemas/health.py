from datetime import datetime
from typing import Literal

from pydantic import BaseModel

ProviderState = Literal["configured", "not_configured"]


class WorkerHealth(BaseModel):
    alive: bool
    last_heartbeat_at: datetime | None


class AiProviders(BaseModel):
    groq: ProviderState
    gemini: ProviderState


class HealthRead(BaseModel):
    status: Literal["ok", "degraded"]
    version: str
    db: Literal["ok", "error"]
    worker: WorkerHealth
    ai_providers: AiProviders
