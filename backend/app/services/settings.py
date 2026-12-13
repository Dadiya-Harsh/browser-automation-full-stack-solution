"""Editable run limits, stored as overrides in the `settings` table.

A key with no row means "use the environment default from config.py". The worker loads the
overrides at the start of every run, so a change applies to the next run without a restart.
"""

import logging
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import Settings
from app.models import Setting
from app.schemas.settings import (
    AiProviderRead,
    BrowserRead,
    LimitsRead,
    LimitsUpdate,
    SettingsRead,
    SettingsUpdate,
)

logger = logging.getLogger(__name__)

# API limit name -> the field on `Settings` it overrides.
LIMIT_FIELDS: dict[str, str] = {
    "max_ai_attempts_per_step": "max_ai_attempts_per_step",
    "max_ai_attempts_per_run": "max_ai_attempts_per_run",
    "breaker_failures_in_a_row": "breaker_failures_in_a_row",
    "max_steps_per_run": "max_steps_per_run",
    "max_run_minutes": "max_run_minutes",
    "takeover_timeout_minutes": "takeover_timeout_minutes",
    "heal_min_confidence": "heal_min_confidence",
    "pruned_dom_token_budget": "pruner_token_budget",
}


async def _load_stored(session: AsyncSession) -> dict[str, Any]:
    rows = await session.scalars(select(Setting).where(Setting.key.in_(LIMIT_FIELDS)))
    return {row.key: row.value for row in rows}


async def load_overrides(session: AsyncSession) -> dict[str, Any]:
    """Saved overrides keyed by `Settings` field name, ready for `Settings.model_copy(update=)`."""
    stored = await _load_stored(session)
    return {LIMIT_FIELDS[key]: value for key, value in stored.items()}


def _read_limits(defaults: Settings, stored: dict[str, Any]) -> LimitsRead:
    values = {key: stored.get(key, getattr(defaults, field)) for key, field in LIMIT_FIELDS.items()}
    return LimitsRead.model_validate(values)


def _provider_status(defaults: Settings) -> list[AiProviderRead]:
    return [
        AiProviderRead(
            name="groq",
            role="primary",
            configured=bool(defaults.groq_api_key.get_secret_value()),
            model=defaults.groq_model,
        ),
        AiProviderRead(
            name="gemini",
            role="fallback",
            configured=bool(defaults.gemini_api_key.get_secret_value()),
            model=defaults.gemini_model,
        ),
    ]


async def get_settings_view(session: AsyncSession, defaults: Settings) -> SettingsRead:
    stored = await _load_stored(session)
    return SettingsRead(
        limits=_read_limits(defaults, stored),
        ai_providers=_provider_status(defaults),
        browser=BrowserRead(driver="chromium"),
    )


async def _apply_limit(session: AsyncSession, key: str, value: float | None) -> None:
    existing = await session.scalar(select(Setting).where(Setting.key == key))
    if value is None:
        await session.execute(delete(Setting).where(Setting.key == key))
    elif existing is None:
        session.add(Setting(key=key, value=value))
    else:
        existing.value = value


def _sent_limits(limits: LimitsUpdate) -> dict[str, float | None]:
    return {key: getattr(limits, key) for key in limits.model_fields_set}


async def update_settings(
    session: AsyncSession, defaults: Settings, body: SettingsUpdate
) -> SettingsRead:
    changes = _sent_limits(body.limits)
    for key, value in changes.items():
        await _apply_limit(session, key, value)
    await session.commit()
    if changes:
        # Only limit names and numbers; nothing secret lives in this table.
        logger.info("settings limits updated", extra={"limits": changes})
    return await get_settings_view(session, defaults)
