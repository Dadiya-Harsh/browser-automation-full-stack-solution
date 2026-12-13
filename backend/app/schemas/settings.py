from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

# Ranges mirror the constraints on the same fields in app/config.py, except
# max_ai_attempts_per_step, which the API caps at 5 (0 turns AI healing off).
MAX_AI_ATTEMPTS_PER_STEP_CAP = 5


class LimitsRead(BaseModel):
    max_ai_attempts_per_step: int
    max_ai_attempts_per_run: int
    breaker_failures_in_a_row: int
    max_steps_per_run: int
    max_run_minutes: float
    takeover_timeout_minutes: float
    heal_min_confidence: float
    pruned_dom_token_budget: int


class LimitsUpdate(BaseModel):
    """Every field is optional. A field sent as `null` clears its saved override."""

    model_config = ConfigDict(extra="forbid")

    max_ai_attempts_per_step: int | None = Field(
        default=None, ge=0, le=MAX_AI_ATTEMPTS_PER_STEP_CAP
    )
    max_ai_attempts_per_run: int | None = Field(default=None, ge=0)
    breaker_failures_in_a_row: int | None = Field(default=None, ge=1)
    max_steps_per_run: int | None = Field(default=None, ge=1)
    max_run_minutes: float | None = Field(default=None, gt=0)
    takeover_timeout_minutes: float | None = Field(default=None, gt=0)
    heal_min_confidence: float | None = Field(default=None, ge=0, le=1)
    pruned_dom_token_budget: int | None = Field(default=None, ge=100)


class SettingsUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    limits: LimitsUpdate = Field(default_factory=LimitsUpdate)


class AiProviderRead(BaseModel):
    name: Literal["groq", "gemini"]
    role: Literal["primary", "fallback"]
    configured: bool
    model: str
    # Nothing records provider errors yet, so this is always null.
    last_error: str | None = None


class BrowserRead(BaseModel):
    driver: Literal["chromium"]


class SettingsRead(BaseModel):
    limits: LimitsRead
    ai_providers: list[AiProviderRead]
    browser: BrowserRead
