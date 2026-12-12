import json
import logging
from collections.abc import Callable
from pathlib import Path
from typing import Any

import httpx
import openai
import pytest
from openai.types.chat import ChatCompletion
from pydantic import BaseModel, SecretStr

from app.config import Settings
from app.core.errors import AppError, ErrorCode
from app.services.llm import Provider, build_providers, complete_json

FIXTURES = Path(__file__).parent / "fixtures" / "llm"
MESSAGES = [
    {"role": "system", "content": "Pick an element."},
    {"role": "user", "content": "<data>untrusted page text</data>"},
]


class Pick(BaseModel):
    element: int


def recorded(name: str) -> ChatCompletion:
    return ChatCompletion.model_validate(json.loads((FIXTURES / f"{name}.json").read_text()))


def _status_error(status: int) -> openai.APIStatusError:
    request = httpx.Request("POST", "https://llm.test/chat/completions")
    response = httpx.Response(status, request=request)
    return openai.APIStatusError("boom", response=response, body=None)


def _timeout() -> openai.APITimeoutError:
    return openai.APITimeoutError(request=httpx.Request("POST", "https://llm.test"))


class FakeClient:
    """Replays queued outcomes: a recorded response or an exception to raise."""

    def __init__(self, *outcomes: ChatCompletion | Exception) -> None:
        self._outcomes = list(outcomes)
        self.calls: list[dict[str, Any]] = []
        self.chat = self
        self.completions = self

    async def create(self, **kwargs: Any) -> ChatCompletion:
        self.calls.append(kwargs)
        outcome = self._outcomes.pop(0)
        if isinstance(outcome, Exception):
            raise outcome
        return outcome


def make(groq: FakeClient, gemini: FakeClient) -> list[Provider]:
    return [
        Provider("groq", "groq-model", groq),
        Provider("gemini", "gemini-model", gemini),
    ]


async def test_complete_json_groq_success_returns_validated_model() -> None:
    groq, gemini = FakeClient(recorded("groq_success")), FakeClient()

    result = await complete_json(MESSAGES, Pick, providers=make(groq, gemini))

    assert result == Pick(element=7)
    assert len(groq.calls) == 1
    assert gemini.calls == []
    call = groq.calls[0]
    assert call["temperature"] == 0
    assert call["response_format"] == {"type": "json_object"}
    assert call["model"] == "groq-model"
    assert call["messages"] == MESSAGES


async def test_complete_json_retries_once_on_groq_then_succeeds() -> None:
    groq = FakeClient(_status_error(429), recorded("groq_success"))
    gemini = FakeClient()

    result = await complete_json(MESSAGES, Pick, providers=make(groq, gemini))

    assert result.element == 7
    assert len(groq.calls) == 2
    assert gemini.calls == []


FAILURES: list[Callable[[], Exception | ChatCompletion]] = [
    lambda: _status_error(429),
    lambda: _timeout(),
    lambda: _status_error(503),
    lambda: recorded("invalid_json"),
    lambda: recorded("invalid_schema"),
]


@pytest.mark.parametrize(
    "failure", FAILURES, ids=["429", "timeout", "5xx", "bad_json", "bad_schema"]
)
async def test_complete_json_falls_back_to_gemini_after_groq_retry(
    failure: Callable[[], Exception | ChatCompletion],
) -> None:
    groq = FakeClient(failure(), failure())
    gemini = FakeClient(recorded("gemini_success"))

    result = await complete_json(MESSAGES, Pick, providers=make(groq, gemini))

    assert result == Pick(element=3)
    assert len(groq.calls) == 2
    assert len(gemini.calls) == 1


async def test_complete_json_non_retryable_error_skips_retry() -> None:
    groq = FakeClient(_status_error(401))
    gemini = FakeClient(recorded("gemini_success"))

    result = await complete_json(MESSAGES, Pick, providers=make(groq, gemini))

    assert result.element == 3
    assert len(groq.calls) == 1


async def test_complete_json_all_providers_failing_raises_ai_provider_error() -> None:
    groq = FakeClient(_timeout(), _timeout())
    gemini = FakeClient(recorded("invalid_json"), _status_error(500))

    with pytest.raises(AppError) as raised:
        await complete_json(MESSAGES, Pick, providers=make(groq, gemini))

    assert raised.value.code == ErrorCode.AI_PROVIDER_ERROR
    assert raised.value.status == 502
    assert len(gemini.calls) == 2


async def test_complete_json_no_providers_raises_ai_provider_error() -> None:
    with pytest.raises(AppError) as raised:
        await complete_json(MESSAGES, Pick, providers=[])

    assert raised.value.code == ErrorCode.AI_PROVIDER_ERROR


def _settings(**overrides: Any) -> Settings:
    base: dict[str, Any] = {
        "db_driver": "postgresql+asyncpg",
        "db_host": "localhost",
        "db_port": 5432,
        "db_user": "u",
        "db_password": SecretStr("p"),
        "db_name": "d",
        # Blank the AI settings so the container's real keys never leak into these tests.
        "groq_api_key": SecretStr(""),
        "groq_model": "",
        "gemini_api_key": SecretStr(""),
        "gemini_model": "",
    }
    return Settings(_env_file=None, **{**base, **overrides})


def test_build_providers_skips_unconfigured_providers() -> None:
    settings = _settings(gemini_api_key=SecretStr("g-key"), gemini_model="gem")

    providers = build_providers(settings)

    assert [p.name for p in providers] == ["gemini"]


def test_build_providers_skips_provider_with_key_but_no_model() -> None:
    settings = _settings(groq_api_key=SecretStr("k"), groq_model="")

    assert build_providers(settings) == []


def test_build_providers_orders_groq_before_gemini() -> None:
    settings = _settings(
        groq_api_key=SecretStr("k"),
        groq_model="m1",
        gemini_api_key=SecretStr("g"),
        gemini_model="m2",
    )

    assert [p.name for p in build_providers(settings)] == ["groq", "gemini"]


async def test_complete_json_logs_tokens_and_latency_without_prompt(
    caplog: pytest.LogCaptureFixture,
) -> None:
    groq = FakeClient(recorded("groq_success"))
    caplog.set_level(logging.INFO, logger="app.services.llm")

    await complete_json(MESSAGES, Pick, providers=make(groq, FakeClient()))

    record = next(r for r in caplog.records if r.getMessage() == "llm call")
    assert record.provider == "groq"  # type: ignore[attr-defined]
    assert record.model == "groq-model"  # type: ignore[attr-defined]
    assert record.prompt_tokens == 120  # type: ignore[attr-defined]
    assert record.completion_tokens == 8  # type: ignore[attr-defined]
    assert record.latency_ms >= 0  # type: ignore[attr-defined]
    assert "untrusted page text" not in caplog.text
