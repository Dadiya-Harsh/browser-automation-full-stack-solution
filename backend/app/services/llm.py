"""The only module that talks to an LLM provider (Groq first, Gemini as fallback)."""

import logging
import time
from collections.abc import Awaitable, Mapping, Sequence
from dataclasses import dataclass
from http import HTTPStatus
from typing import Any, Protocol

import openai
from openai import AsyncOpenAI
from openai.types.chat import ChatCompletion
from pydantic import BaseModel, ValidationError

from app.config import Settings, get_settings
from app.core.errors import AppError, ErrorCode

logger = logging.getLogger(__name__)

REQUEST_TIMEOUT_SECONDS = 30.0
# The first attempt plus one retry on the same provider.
ATTEMPTS_PER_PROVIDER = 2
# The SDK would otherwise retry on its own and hide attempts from our logs.
SDK_MAX_RETRIES = 0
TEMPERATURE = 0
AI_ERROR_MESSAGE = "All AI providers failed"

Message = Mapping[str, str]


class _Completions(Protocol):
    # `Any` args keep AsyncOpenAI's heavily overloaded `create` assignable; the call site in
    # `_attempt` passes a fixed set of keywords and the result is typed as ChatCompletion.
    def create(self, *args: Any, **kwargs: Any) -> Awaitable[ChatCompletion]: ...


class _Chat(Protocol):
    @property
    def completions(self) -> _Completions: ...


class ChatClient(Protocol):
    """The slice of `AsyncOpenAI` this module uses, so tests can pass a fake without network."""

    @property
    def chat(self) -> _Chat: ...


@dataclass(frozen=True)
class Provider:
    name: str
    model: str
    client: ChatClient


@dataclass
class CallMeta:
    """Filled in by `complete_json` for the call that answered: who answered and what it cost."""

    provider: str | None = None
    model: str | None = None
    prompt_tokens: int | None = None
    completion_tokens: int | None = None
    latency_ms: int | None = None


class _AttemptFailedError(Exception):
    """One call failed. `retryable` says whether trying the same provider again can help."""

    def __init__(self, reason: str, *, retryable: bool) -> None:
        super().__init__(reason)
        self.reason = reason
        self.retryable = retryable


def is_configured(settings: Settings) -> bool:
    """True when at least one provider has both a key and a model."""
    pairs = (
        (settings.groq_api_key, settings.groq_model),
        (settings.gemini_api_key, settings.gemini_model),
    )
    return any(key.get_secret_value() and model for key, model in pairs)


def build_providers(settings: Settings) -> list[Provider]:
    """Groq then Gemini, leaving out any provider without a key or model."""
    candidates = (
        ("groq", settings.groq_api_key, settings.groq_model, settings.groq_base_url),
        ("gemini", settings.gemini_api_key, settings.gemini_model, settings.gemini_base_url),
    )
    providers: list[Provider] = []
    for name, key, model, base_url in candidates:
        api_key = key.get_secret_value()
        if not api_key or not model:
            continue
        client = AsyncOpenAI(
            api_key=api_key,
            base_url=base_url,
            timeout=REQUEST_TIMEOUT_SECONDS,
            max_retries=SDK_MAX_RETRIES,
        )
        providers.append(Provider(name=name, model=model, client=client))
    return providers


async def complete_json[SchemaT: BaseModel](
    messages: Sequence[Message],
    schema: type[SchemaT],
    *,
    providers: Sequence[Provider] | None = None,
    meta: CallMeta | None = None,
) -> SchemaT:
    """Ask the LLM for JSON and return it validated against `schema`.

    Callers put untrusted page text in a user message, never in the system message. Pass `meta`
    to learn which provider answered and the token counts for the audit trail.
    """
    chosen = build_providers(get_settings()) if providers is None else list(providers)
    for provider in chosen:
        result = await _try_provider(provider, messages, schema, meta)
        if result is not None:
            return result
    raise AppError(
        ErrorCode.AI_PROVIDER_ERROR,
        AI_ERROR_MESSAGE,
        HTTPStatus.BAD_GATEWAY,
        {"providers_tried": [p.name for p in chosen]},
    )


async def _try_provider[SchemaT: BaseModel](
    provider: Provider,
    messages: Sequence[Message],
    schema: type[SchemaT],
    meta: CallMeta | None = None,
) -> SchemaT | None:
    for attempt in range(1, ATTEMPTS_PER_PROVIDER + 1):
        try:
            return await _attempt(provider, messages, schema, meta)
        except _AttemptFailedError as exc:
            logger.warning(
                "llm call failed",
                extra={
                    "provider": provider.name,
                    "model": provider.model,
                    "attempt": attempt,
                    "reason": exc.reason,
                },
            )
            if not exc.retryable:
                return None
    return None


async def _attempt[SchemaT: BaseModel](
    provider: Provider,
    messages: Sequence[Message],
    schema: type[SchemaT],
    meta: CallMeta | None = None,
) -> SchemaT:
    started = time.perf_counter()
    try:
        response = await provider.client.chat.completions.create(
            model=provider.model,
            messages=[dict(m) for m in messages],
            temperature=TEMPERATURE,
            response_format={"type": "json_object"},
        )
    except openai.APITimeoutError as exc:
        raise _AttemptFailedError("timeout", retryable=True) from exc
    except openai.APIStatusError as exc:
        retryable = exc.status_code == HTTPStatus.TOO_MANY_REQUESTS or exc.status_code >= 500
        raise _AttemptFailedError(f"http_{exc.status_code}", retryable=retryable) from exc
    except openai.APIConnectionError as exc:
        raise _AttemptFailedError("connection_error", retryable=True) from exc

    latency_ms = round((time.perf_counter() - started) * 1000)
    usage = getattr(response, "usage", None)
    if meta is not None:
        meta.provider, meta.model = provider.name, provider.model
        meta.prompt_tokens = getattr(usage, "prompt_tokens", None)
        meta.completion_tokens = getattr(usage, "completion_tokens", None)
        meta.latency_ms = latency_ms
    logger.info(
        "llm call",
        extra={
            "provider": provider.name,
            "model": provider.model,
            "prompt_tokens": getattr(usage, "prompt_tokens", None),
            "completion_tokens": getattr(usage, "completion_tokens", None),
            "latency_ms": latency_ms,
        },
    )
    return _parse(response, schema)


def _parse[SchemaT: BaseModel](response: ChatCompletion, schema: type[SchemaT]) -> SchemaT:
    try:
        content = response.choices[0].message.content
    except (AttributeError, IndexError, TypeError) as exc:
        raise _AttemptFailedError("empty_response", retryable=True) from exc
    if not content:
        raise _AttemptFailedError("empty_response", retryable=True)
    try:
        return schema.model_validate_json(content)
    except ValidationError as exc:
        raise _AttemptFailedError("invalid_output", retryable=True) from exc
