"""The step executor: resolve templates, run the action, and fall back in a fixed order.

Order per step: main selector, each fallback selector, then clear a blocking popup (a learned
handler, no AI, then the simple close) and retry once, then self-healing: the AI closes a popup
the simple close could not handle, then repairs the selector. If all of that fails the step
fails with a screenshot and raw DOM saved. The runner stops the run on the first failed step.
"""

import asyncio
import dataclasses
import logging
import re
import uuid
from collections.abc import Callable
from pathlib import Path

from playwright.async_api import Error as PlaywrightError
from playwright.async_api import TimeoutError as PlaywrightTimeoutError

from app.engine import actions, artifacts, guards, heal_verify, modals
from app.engine import healer as healer_module
from app.engine.step_types import (
    Attempt,
    DownloadInfo,
    Failure,
    Healer,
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
    "Healer",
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
KIND_MODAL_HANDLER = "modal_handler"
KIND_AI_HEAL = "ai_heal"
KIND_AI_MODAL = "ai_modal"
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
    extra: Attempt | None = None,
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
        | (extra or {})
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


async def _dismiss(ctx: StepContext, attempts: list[Attempt]) -> str:
    """Try the simple close; returns its outcome (`closed`, `no_modal` or `failed`)."""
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
    return outcome


async def _close_learned_popup(ctx: StepContext, attempts: list[Attempt]) -> bool:
    """Close a popup this workflow already learned to close. No AI, no waiting for it to appear."""
    handlers = ctx.workflow.modal_handlers
    if not handlers:
        return False
    loop = _loop_time()
    started = loop()
    try:
        used = await modals.close_with_handlers(
            ctx.page, handlers, timeout_ms=ctx.settings.modal_dismiss_timeout_ms
        )
    except PlaywrightError:
        logger.warning("learned popup handler errored", exc_info=True)
        return False
    if used is None:
        return False
    attempts.append(
        {
            "kind": KIND_MODAL_HANDLER,
            "selector": used,
            "result": modals.OUTCOME_CLOSED,
            "duration_ms": _millis(loop() - started),
        }
    )
    return True


async def _heal_selector(
    ctx: StepContext, action: actions.Action, healer: Healer, attempts: list[Attempt]
) -> tuple[StepResult | None, Failure | None]:
    async def perform(
        selector: str, heal_id: uuid.UUID
    ) -> tuple[StepResult | None, Failure | None]:
        extra: Attempt = {"heal_id": str(heal_id)}
        return await _attempt(ctx, action, KIND_AI_HEAL, selector, attempts, extra)

    result, failure = await healer.heal_selector(ctx, perform, attempts)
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


async def _retry_after_popup(
    ctx: StepContext, action: actions.Action, attempts: list[Attempt]
) -> tuple[StepResult | None, Failure | None, bool]:
    """Clear a blocking popup without AI (learned handler, then simple close) and retry once.

    The flag is True when the simple close found a popup it could not close.
    """
    closed = await _close_learned_popup(ctx, attempts)
    stuck = False
    if not closed:
        outcome = await _dismiss(ctx, attempts)
        closed, stuck = outcome == modals.OUTCOME_CLOSED, outcome == modals.OUTCOME_FAILED
    if not closed:
        return None, None, stuck
    result, failure = await _sweep(ctx, action, attempts)
    return result, failure, stuck


async def _unblock_popup_step(
    ctx: StepContext, action: actions.Action, attempts: list[Attempt], failure: StepFailure
) -> tuple[StepResult | None, Failure | None]:
    """A dismiss_modal step could not close its popup: a learned handler first, then the AI."""
    if await _close_learned_popup(ctx, attempts):
        result, failure_after = await _sweep(ctx, action, attempts)
        blocked = isinstance(failure_after, StepFailure) and failure_after.blocked_by_popup
        if result is not None or not blocked:
            return result, failure_after
    return await _heal_popup_step(ctx, action, attempts, failure)


async def _heal_popup_step(
    ctx: StepContext, action: actions.Action, attempts: list[Attempt], failure: StepFailure
) -> tuple[StepResult | None, Failure | None]:
    """A dismiss_modal step met a popup it cannot close: let the AI find the close button."""
    healer = ctx.healer
    if healer is None or not healer.supports_popup() or not await healer.heal_modal(ctx, attempts):
        return None, failure
    return await _sweep(ctx, action, attempts)


def _with_selector_error(
    ctx: StepContext, heal_failure: Failure | None, failure: Failure | None
) -> Failure | None:
    """Keep why the saved selector failed next to the heal's own failure (heal_no_match), so the
    run's error still names the original problem. The text is masked and cut short."""
    if not isinstance(heal_failure, StepFailure) or failure is None:
        return heal_failure or failure
    original, _ = _describe(failure, ctx.state.secrets)
    return StepFailure(
        f"{heal_failure}; selector error: {original[:SHORT_ERROR_LENGTH]}",
        fatal=heal_failure.fatal,
        blocked_by_popup=heal_failure.blocked_by_popup,
    )


async def _run(
    ctx: StepContext, attempts: list[Attempt]
) -> tuple[StepResult | None, Failure | None]:
    action = actions.ACTIONS[ctx.step.action]
    result, failure = await _sweep(ctx, action, attempts)
    if isinstance(failure, StepFailure) and failure.blocked_by_popup:
        return await _unblock_popup_step(ctx, action, attempts, failure)
    if result is not None or _is_fatal(failure):
        return result, failure
    stuck = False
    if ctx.step.selector is not None:
        result, retry_failure, stuck = await _retry_after_popup(ctx, action, attempts)
        failure = retry_failure or failure
        if result is not None or _is_fatal(failure):
            return result, failure
    healer = ctx.healer
    if healer is None or not healer.supports(ctx):
        return None, failure
    if stuck and await healer.heal_modal(ctx, attempts):
        result, failure = await _sweep(ctx, action, attempts)
        if result is not None or _is_fatal(failure):
            return result, failure
    healed, heal_failure = await _heal_selector(ctx, action, healer, attempts)
    return healed, _with_selector_error(ctx, heal_failure, failure)


def _healer_gave_up(failure: Failure | None) -> bool:
    """The AI looked at the page and found nothing for this step: a human has to."""
    return isinstance(failure, StepFailure) and str(failure).startswith(
        healer_module.REASON_NO_MATCH
    )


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


def _heal_id_of(attempts: list[Attempt]) -> uuid.UUID | None:
    """The heal that fixed the step, else the last one tried."""
    healed = [a for a in attempts if a.get("heal_id")]
    if not healed:
        return None
    best = next(
        (a for a in reversed(healed) if a["result"] in {RESULT_PASSED, modals.OUTCOME_CLOSED}),
        healed[-1],
    )
    return uuid.UUID(best["heal_id"])


def _healed_a_popup(attempts: list[Attempt]) -> bool:
    return any(
        a["kind"] == KIND_AI_MODAL and a["result"] == modals.OUTCOME_CLOSED for a in attempts
    )


def _attach_heal_evidence(ctx: StepContext, result: StepResult, attempts: list[Attempt]) -> None:
    """A healed step keeps the screenshot, DOM and pruned list the healer saved (N3)."""
    result.heal_id = _heal_id_of(attempts)
    if result.heal_id is None:
        return
    run_dir, order = ctx.run_dir, ctx.step.order
    # A popup-only heal has just the popup's list; a selector heal's list is the main one.
    for pruned in (
        artifacts.pruned_file(run_dir, order),
        artifacts.pruned_file(run_dir, order, healer_module.POPUP_VARIANT),
    ):
        if pruned.is_file():
            result.pruned_dom_path = str(pruned)
            break
    existing = {
        "screenshot_path": artifacts.screenshot_file(run_dir, order),
        "dom_path": artifacts.dom_file(run_dir, order),
    }
    for field_name, path in existing.items():
        if getattr(result, field_name) is None and Path(path).is_file():
            setattr(result, field_name, str(path))


async def _remember_form(ctx: StepContext, result: StepResult, url_before: str) -> None:
    """Keep the form of the element this step used, as the anchor for a later heal.

    A step that moved to another URL drops the anchor: the old form says nothing about the new
    page (an in-page link can stay in the DOM and still lead to a form). Left as it was when the
    element is gone on the same URL (a click to the next step of a one-form wizard)."""
    if ctx.page.url != url_before:
        ctx.state.last_form = None
        return
    if (
        result.status not in {StepStatus.PASSED, StepStatus.HEALED}
        or not result.used_selector
        or ctx.step.action not in heal_verify.SUPPORTED_ACTIONS
    ):
        return
    found = await heal_verify.form_anchor_of(
        actions.scope(ctx), result.used_selector, ctx.timeout_ms
    )
    if found is not None:
        ctx.state.last_form = found


async def execute_step(ctx: StepContext) -> StepResult:
    """Run one step to a final result. Never raises for step-level failures."""
    if _probes_for_session(ctx) and (skipped := await _skip_if_session_active(ctx)) is not None:
        return skipped
    attempts: list[Attempt] = []
    url_before = ctx.page.url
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
    needs_human = False
    try:
        done, failure = await _run(ctx, attempts)
    except guards.HealBudgetExhausted as exhausted:
        # The attempts and the evidence the healer gathered stay on the step's row; the runner
        # pauses the run for a human, or fails it with this reason when takeover is off.
        done, failure = None, StepFailure(exhausted.reason)
        needs_human = True
    if done is None:
        result = await _failed(ctx, attempts, failure)
        result.needs_human = needs_human or _healer_gave_up(failure)
    else:
        result = done
        result.attempts = attempts
        # A popup the AI had to close is a heal even when the step's own selector worked.
        if result.status == StepStatus.PASSED and _healed_a_popup(attempts):
            result.status = StepStatus.HEALED
    await _remember_form(ctx, result, url_before)
    _attach_heal_evidence(ctx, result, attempts)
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
