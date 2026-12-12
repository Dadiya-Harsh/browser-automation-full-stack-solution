"""The step executor: resolve templates, run the action, and fall back in a fixed order.

Order per step: main selector, each fallback selector, dismiss a blocking popup and retry once,
then the optional `heal` hook (self-healing plugs in there). If all of that fails the step fails
with a screenshot and raw DOM saved. The runner stops the run on the first failed step.
"""

import asyncio
import dataclasses
import logging
import re
from collections.abc import Callable
from typing import Any

from playwright.async_api import Error as PlaywrightError
from playwright.async_api import TimeoutError as PlaywrightTimeoutError

from app.engine import actions, artifacts, modals
from app.engine.step_types import (
    DownloadInfo,
    HealHook,
    ResolvedStep,
    RunState,
    StepContext,
    StepExecutor,
    StepFailure,
    StepResult,
)
from app.engine.templates import mask_secrets, resolve_step
from app.models.enums import StepAction, StepStatus

__all__ = [
    "DownloadInfo",
    "HealHook",
    "ResolvedStep",
    "RunState",
    "StepContext",
    "StepExecutor",
    "StepFailure",
    "StepResult",
    "execute_step",
]

logger = logging.getLogger(__name__)

KIND_SELECTOR = "selector"
KIND_FALLBACK = "fallback"
KIND_MODAL_DISMISS = "modal_dismiss"
KIND_AI_HEAL = "ai_heal"
RESULT_PASSED = "passed"
RESULT_FAILED = "failed"
RESULT_NOT_FOUND = "not_found"
RESULT_TIMEOUT = "timeout"
KIND_SESSION_ACTIVE = "session_active"
RESULT_SKIPPED = "skipped"
RESULT_BLOCKED = "blocked_by_modal"
BLOCKED_MARKER = "intercepts pointer events"
SHORT_ERROR_LENGTH = 300
DETAIL_ERROR_LENGTH = 4000
MAX_URL_LENGTH = 2048
_CREDENTIAL_TEMPLATE = re.compile(r"\{\{\s*credential\.")

Attempt = dict[str, Any]
Failure = StepFailure | PlaywrightError


def _millis(seconds: float) -> int:
    return int(seconds * 1000)


def _touches_credential(ctx: StepContext) -> bool:
    return bool(_CREDENTIAL_TEMPLATE.search(ctx.step.value_template or ""))


async def _classify(ctx: StepContext, selector: str | None, error: PlaywrightError) -> str:
    if BLOCKED_MARKER in str(error):
        return RESULT_BLOCKED
    if selector:
        try:
            if await actions.selector_matches(dataclasses.replace(ctx, selector=selector)) == 0:
                return RESULT_NOT_FOUND
        except PlaywrightError:
            logger.debug("could not count matches after a failed attempt")
    return RESULT_TIMEOUT if isinstance(error, PlaywrightTimeoutError) else RESULT_FAILED


async def _attempt(
    ctx: StepContext,
    action: actions.Action,
    kind: str,
    selector: str | None,
    attempts: list[Attempt],
) -> tuple[StepResult | None, Failure | None]:
    loop = _loop_time()
    started = loop()
    result: StepResult | None = None
    failure: Failure | None = None
    outcome = RESULT_PASSED
    try:
        result = await action(dataclasses.replace(ctx, selector=selector))
    except StepFailure as exc:
        failure, outcome = exc, RESULT_FAILED
    except PlaywrightError as exc:
        failure, outcome = exc, await _classify(ctx, selector, exc)
    attempts.append(
        {
            "kind": kind,
            "selector": selector,
            "result": outcome,
            "duration_ms": _millis(loop() - started),
        }
    )
    return result, failure


def _loop_time() -> Callable[[], float]:
    return asyncio.get_running_loop().time


def _candidates(ctx: StepContext) -> list[tuple[str, str | None]]:
    step = ctx.step
    return [(KIND_SELECTOR, step.selector)] + [(KIND_FALLBACK, s) for s in step.fallback_selectors]


async def _sweep(
    ctx: StepContext, action: actions.Action, attempts: list[Attempt]
) -> tuple[StepResult | None, Failure | None]:
    failure: Failure | None = None
    for kind, selector in _candidates(ctx):
        result, failure = await _attempt(ctx, action, kind, selector, attempts)
        if result is not None:
            return result, None
        if isinstance(failure, StepFailure) and failure.fatal:
            break
    return None, failure


def _is_fatal(failure: Failure | None) -> bool:
    return isinstance(failure, StepFailure) and failure.fatal


async def _dismiss(ctx: StepContext, attempts: list[Attempt]) -> bool:
    loop = _loop_time()
    started = loop()
    try:
        found = await modals.dismiss_modal(
            ctx.page, timeout_ms=ctx.settings.modal_dismiss_timeout_ms
        )
        outcome, used = found.outcome, found.selector
    except PlaywrightError:
        logger.warning("popup dismissal errored", exc_info=True)
        outcome, used = modals.OUTCOME_FAILED, None
    attempts.append(
        {
            "kind": KIND_MODAL_DISMISS,
            "selector": used,
            "result": outcome,
            "duration_ms": _millis(loop() - started),
        }
    )
    return outcome == modals.OUTCOME_CLOSED


async def _heal(
    ctx: StepContext, action: actions.Action, attempts: list[Attempt]
) -> tuple[StepResult | None, Failure | None]:
    assert ctx.heal is not None
    selector = await ctx.heal(ctx, attempts)
    if selector is None:
        return None, None
    result, failure = await _attempt(ctx, action, KIND_AI_HEAL, selector, attempts)
    if result is not None:
        result.status = StepStatus.HEALED
    return result, failure


def _describe(failure: Failure | None, secrets: set[str]) -> tuple[str, str | None]:
    if failure is None:
        return "step failed", None
    text = mask_secrets(str(failure), secrets)
    if isinstance(failure, StepFailure):
        return text, None
    first_line = text.strip().splitlines()[0] if text.strip() else type(failure).__name__
    return first_line[:SHORT_ERROR_LENGTH], text[:DETAIL_ERROR_LENGTH]


async def _failed(ctx: StepContext, attempts: list[Attempt], failure: Failure | None) -> StepResult:
    secrets = ctx.state.secrets
    error, detail = _describe(failure, secrets)
    evidence = await artifacts.capture_failure(
        ctx.page,
        ctx.run_dir,
        ctx.step.order,
        secrets=secrets,
        skip_screenshot=_touches_credential(ctx),
    )
    return StepResult(
        status=StepStatus.FAILED,
        attempts=attempts,
        error=error,
        error_detail=detail,
        screenshot_path=evidence.screenshot_path,
        dom_path=evidence.dom_path,
    )


async def _run(
    ctx: StepContext, attempts: list[Attempt]
) -> tuple[StepResult | None, Failure | None]:
    action = actions.ACTIONS[ctx.step.action]
    result, failure = await _sweep(ctx, action, attempts)
    if result is not None or _is_fatal(failure):
        return result, failure
    has_selector = ctx.step.selector is not None
    if has_selector and await _dismiss(ctx, attempts):
        result, failure = await _sweep(ctx, action, attempts)
        if result is not None or _is_fatal(failure):
            return result, failure
    if ctx.heal is not None:
        healed, heal_failure = await _heal(ctx, action, attempts)
        if healed is not None or heal_failure is not None:
            return healed, heal_failure
    return None, failure


def _probes_for_session(ctx: StepContext) -> bool:
    """Login-block steps with a selector are probed; the popup closer already tolerates absence."""
    step = ctx.step
    return (
        ctx.session_tolerant
        and step.selector is not None
        and (step.action != StepAction.DISMISS_MODAL)
    )


async def _skip_if_session_active(ctx: StepContext) -> StepResult | None:
    """A saved session loaded: if none of the step's selectors shows up, the login is done."""
    loop = _loop_time()
    started = loop()
    timeout_ms = ctx.settings.session_login_probe_timeout_ms
    for _, selector in _candidates(ctx):
        if selector and await actions.selector_visible(
            dataclasses.replace(ctx, selector=selector), timeout_ms
        ):
            return None
    note: Attempt = {
        "kind": KIND_SESSION_ACTIVE,
        "selector": ctx.step.selector,
        "result": RESULT_SKIPPED,
        "duration_ms": _millis(loop() - started),
    }
    logger.info(
        "step skipped, saved session is active",
        extra={"run_id": str(ctx.run_id), "step_order": ctx.step.order},
    )
    return StepResult(
        status=StepStatus.SKIPPED, attempts=[note], page_url=ctx.page.url[:MAX_URL_LENGTH]
    )


async def execute_step(ctx: StepContext) -> StepResult:
    """Run one step to a final result. Never raises for step-level failures."""
    if _probes_for_session(ctx) and (skipped := await _skip_if_session_active(ctx)) is not None:
        return skipped
    attempts: list[Attempt] = []
    try:
        resolved = resolve_step(
            ctx.step,
            workflow=ctx.workflow,
            credential=ctx.credential,
            profile=ctx.profile,
            profile_files=ctx.profile_files,
            settings=ctx.settings,
        )
    except StepFailure as exc:
        result = await _failed(ctx, attempts, exc)
        result.page_url = ctx.page.url[:MAX_URL_LENGTH]
        return result
    ctx.state.secrets |= resolved.secrets
    ctx = dataclasses.replace(
        ctx,
        resolved=resolved,
        timeout_ms=ctx.step.timeout_ms or ctx.settings.action_default_timeout_ms,
        run_step=execute_step,
    )
    done, failure = await _run(ctx, attempts)
    if done is None:
        result = await _failed(ctx, attempts, failure)
    else:
        result = done
        result.attempts = attempts
    result.page_url = ctx.page.url[:MAX_URL_LENGTH]
    logger.info(
        "step finished",
        extra={
            "run_id": str(ctx.run_id),
            "step_order": ctx.step.order,
            "action": ctx.step.action.value,
            "status": result.status.value,
        },
    )
    return result
