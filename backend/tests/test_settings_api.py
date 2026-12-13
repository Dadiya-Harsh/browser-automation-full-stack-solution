import logging
from collections.abc import AsyncIterator
from typing import Any

import httpx
import pytest
from fastapi import FastAPI
from pydantic import SecretStr
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_app_settings, get_db
from app.config import Settings, get_settings
from app.main import create_app
from app.models import User
from app.services import auth as auth_service
from app.services import settings as settings_service

EMAIL = "limits@autofill.local"
PASSWORD = "limits-password-123"
JWT = "test-secret-" + "z" * 32
GROQ_KEY = "gsk_super_secret_groq_key"
GEMINI_KEY = "AIza_super_secret_gemini_key"
LOGIN = "/api/auth/login"
SETTINGS = "/api/settings"


@pytest.fixture
def settings() -> Settings:
    return get_settings().model_copy(
        update={
            "jwt_secret": SecretStr(JWT),
            "groq_api_key": SecretStr(GROQ_KEY),
            "groq_model": "groq-model",
            "gemini_api_key": SecretStr(""),
            "gemini_model": "gemini-model",
            "max_ai_attempts_per_step": 2,
            "max_ai_attempts_per_run": 5,
            "breaker_failures_in_a_row": 3,
            "max_steps_per_run": 200,
            "max_run_minutes": 10.0,
            "takeover_timeout_minutes": 15.0,
            "heal_min_confidence": 0.6,
            "pruner_token_budget": 2500,
        }
    )


@pytest.fixture
async def user(session: AsyncSession) -> User:
    account = User(email=EMAIL, password_hash=auth_service.hash_password(PASSWORD))
    session.add(account)
    await session.flush()
    return account


@pytest.fixture
def app(session: AsyncSession, settings: Settings) -> FastAPI:
    application = create_app()

    async def _db() -> AsyncIterator[AsyncSession]:
        yield session

    application.dependency_overrides[get_db] = _db
    application.dependency_overrides[get_app_settings] = lambda: settings
    return application


@pytest.fixture
async def client(app: FastAPI, user: User) -> AsyncIterator[httpx.AsyncClient]:
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as http_client:
        login = await http_client.post(LOGIN, json={"email": user.email, "password": PASSWORD})
        assert login.status_code == 200
        yield http_client


async def _patch(client: httpx.AsyncClient, limits: dict[str, Any]) -> httpx.Response:
    return await client.patch(SETTINGS, json={"limits": limits})


async def test_get_returns_environment_defaults_without_overrides(
    client: httpx.AsyncClient,
) -> None:
    response = await client.get(SETTINGS)

    assert response.status_code == 200
    assert response.json() == {
        "limits": {
            "max_ai_attempts_per_step": 2,
            "max_ai_attempts_per_run": 5,
            "breaker_failures_in_a_row": 3,
            "max_steps_per_run": 200,
            "max_run_minutes": 10,
            "takeover_timeout_minutes": 15,
            "heal_min_confidence": 0.6,
            "pruned_dom_token_budget": 2500,
        },
        "ai_providers": [
            {
                "name": "groq",
                "role": "primary",
                "configured": True,
                "model": "groq-model",
                "last_error": None,
            },
            {
                "name": "gemini",
                "role": "fallback",
                "configured": False,
                "model": "gemini-model",
                "last_error": None,
            },
        ],
        "browser": {"driver": "chromium"},
    }


async def test_patch_persists_and_partial_patch_keeps_other_overrides(
    client: httpx.AsyncClient,
) -> None:
    first = await _patch(client, {"max_ai_attempts_per_step": 3, "heal_min_confidence": 0.7})
    second = await _patch(client, {"pruned_dom_token_budget": 3000})

    assert first.status_code == 200
    assert first.json()["limits"]["max_ai_attempts_per_step"] == 3
    limits = (await client.get(SETTINGS)).json()["limits"]
    assert limits["max_ai_attempts_per_step"] == 3
    assert limits["heal_min_confidence"] == 0.7
    assert limits["pruned_dom_token_budget"] == 3000
    assert second.json()["limits"] == limits
    assert limits["max_steps_per_run"] == 200


async def test_null_clears_one_override_and_keeps_the_rest(client: httpx.AsyncClient) -> None:
    await _patch(client, {"max_ai_attempts_per_step": 4, "max_steps_per_run": 50})

    response = await _patch(client, {"max_ai_attempts_per_step": None})

    limits = response.json()["limits"]
    assert limits["max_ai_attempts_per_step"] == 2
    assert limits["max_steps_per_run"] == 50


async def test_null_for_every_limit_resets_to_defaults(client: httpx.AsyncClient) -> None:
    defaults = (await client.get(SETTINGS)).json()["limits"]
    await _patch(client, {"max_ai_attempts_per_step": 0, "max_run_minutes": 1.5})

    response = await _patch(client, {key: None for key in defaults})

    assert response.json()["limits"] == defaults


async def test_zero_attempts_per_step_is_allowed(client: httpx.AsyncClient) -> None:
    response = await _patch(client, {"max_ai_attempts_per_step": 0})

    assert response.status_code == 200
    assert response.json()["limits"]["max_ai_attempts_per_step"] == 0


@pytest.mark.parametrize(
    ("limit", "bad_value"),
    [
        ("max_ai_attempts_per_step", -1),
        ("max_ai_attempts_per_step", 6),
        ("max_ai_attempts_per_run", -1),
        ("breaker_failures_in_a_row", 0),
        ("max_steps_per_run", 0),
        ("max_run_minutes", 0),
        ("takeover_timeout_minutes", 0),
        ("heal_min_confidence", -0.1),
        ("heal_min_confidence", 1.1),
        ("pruned_dom_token_budget", 99),
        ("max_steps_per_run", "many"),
    ],
)
async def test_out_of_range_value_returns_422_and_saves_nothing(
    client: httpx.AsyncClient, limit: str, bad_value: Any
) -> None:
    before = (await client.get(SETTINGS)).json()

    response = await _patch(client, {"max_run_minutes": 77, limit: bad_value})

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_error"
    assert (await client.get(SETTINGS)).json() == before


async def test_unknown_limit_returns_422(client: httpx.AsyncClient) -> None:
    response = await _patch(client, {"groq_api_key": "x"})

    assert response.status_code == 422


@pytest.mark.parametrize("method", ["get", "patch"])
async def test_cookie_is_required(app: FastAPI, method: str) -> None:
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as anonymous:
        response = await anonymous.request(method, SETTINGS, json={"limits": {}})

    assert response.status_code == 401


async def test_responses_and_logs_never_contain_api_keys(
    client: httpx.AsyncClient, caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level(logging.DEBUG):
        got = await client.get(SETTINGS)
        patched = await _patch(client, {"max_ai_attempts_per_step": 1})

    for text in (got.text, patched.text, caplog.text):
        assert GROQ_KEY not in text
        assert GEMINI_KEY not in text
        assert "api_key" not in text


async def test_update_logs_key_names_and_values(
    client: httpx.AsyncClient, caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level(logging.INFO, logger=settings_service.logger.name):
        await _patch(client, {"max_steps_per_run": 12})

    record = next(r for r in caplog.records if r.getMessage() == "settings limits updated")
    assert record.__dict__["limits"] == {"max_steps_per_run": 12}


async def test_load_overrides_maps_to_settings_field_names(
    client: httpx.AsyncClient, session: AsyncSession
) -> None:
    await _patch(client, {"pruned_dom_token_budget": 4000, "max_steps_per_run": 9})

    overrides = await settings_service.load_overrides(session)

    assert overrides == {"pruner_token_budget": 4000, "max_steps_per_run": 9}
