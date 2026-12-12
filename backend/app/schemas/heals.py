import uuid
from datetime import datetime

from pydantic import BaseModel

from app.models.enums import HealKind, HealSource


class PrunedDomRead(BaseModel):
    """The numbered element list the AI saw, as saved by the pruner."""

    token_estimate: int
    element_count: int
    lines: list[str]


class HealRead(BaseModel):
    id: uuid.UUID
    workflow_id: uuid.UUID
    workflow_name: str
    step_id: uuid.UUID | None
    step_order: int | None
    step_intent: str | None
    run_id: uuid.UUID | None
    kind: HealKind
    source: HealSource
    old_selector: str | None
    new_selector: str | None
    chosen_element: str | None
    reason: str | None
    confidence: float | None
    provider: str | None
    model: str | None
    prompt_tokens: int | None
    completion_tokens: int | None
    verified: bool
    rejected_reason: str | None
    rolled_back: bool
    created_at: datetime


class HealDetail(HealRead):
    pruned_dom: PrunedDomRead | None
