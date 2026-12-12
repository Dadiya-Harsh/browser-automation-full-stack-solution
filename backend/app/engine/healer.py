"""Self-healing: ask the LLM for the broken step's target, verify it, save the repair.

Runs only after the saved selector, its fallbacks and the simple popup close have failed. The AI
picks an element number from the pruned page; `heal_verify` builds and checks the selector. A
rejected answer is logged as a `heal_events` row and the next try excludes that element, within
the per-step and per-run budgets of `guards`. A verified repair becomes the step's main selector
(the old one moves to the front of the fallbacks) so later runs make no AI call.
"""

import logging
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any
from urllib.parse import urlsplit

from playwright.async_api import Error as PlaywrightError
from playwright.async_api import Frame

from app.config import Settings
from app.core.errors import AppError
from app.engine import actions, artifacts, heal_prompt, heal_verify, modals, pruner
from app.engine.heal_prompt import HealAnswer, Prompt
from app.engine.heal_verify import Rejection
from app.engine.pruner import PrunedPage, PruneIntent
from app.engine.queue import SessionFactory
from app.engine.step_types import (
    Attempt,
    Failure,
    PerformAttempt,
    StepContext,
    StepFailure,
    StepResult,
)
from app.engine.templates import mask_secrets
from app.models import HealEvent, Workflow, WorkflowStep
from app.models.enums import HealKind, HealSource
from app.services import llm

logger = logging.getLogger(__name__)

KIND_AI_HEAL = "ai_heal"
KIND_AI_MODAL = "ai_modal"
RESULT_REJECTED = "rejected"
RESULT_CLOSED = "closed"
REASON_PROVIDER_ERROR = "ai_provider_error"
# The run's error when the model itself said nothing on the page fits; not a budget problem.
REASON_NO_MATCH = "heal_no_match"
NO_MATCH_MESSAGE = f"{REASON_NO_MATCH}: the AI found no matching element for this step"
MODAL_INTENT = "close dismiss the blocking popup"
MAX_REASON_CHARS = 300
# Stored on events for steps where healing could not start, so they read differently from a
# rejected AI answer.
REASON_NOT_ASKED = "not_asked: "
MODE_SELECTOR = "selector"
MODE_POPUP = "popup"
# The popup list is evidence too, but the step's own pruned file belongs to the selector heal.
POPUP_VARIANT = "popup"
# A workflow that keeps meeting new popups must not grow its handler list without bound.
MAX_MODAL_HANDLERS = 20


@dataclass
class _Round:
    """One AI try: the answer (None if the providers failed) and what it cost."""

    heal_id: uuid.UUID = field(default_factory=uuid.uuid4)
    answer: HealAnswer | None = None
    meta: llm.CallMeta = field(default_factory=llm.CallMeta)
    line: str | None = None
    selector: str | None = None


def _short(text: str, secrets: set[str]) -> str:
    return mask_secrets(text, secrets)[:MAX_REASON_CHARS]


class AiHealer:
    """One per run. Holds the DB access and the providers; every decision is per step."""

    def __init__(self, factory: SessionFactory, settings: Settings) -> None:
        self._factory = factory
        self._settings = settings
        self._providers = llm.build_providers(settings)
        self._captured: set[tuple[uuid.UUID, str]] = set()

    @property
    def _max_rounds(self) -> int:
        """One round past the per-step budget, so the guard (not this bound) is what stops the
        loop and reports the exhausted budget."""
        return self._settings.max_ai_attempts_per_step + 1

    def supports(self, ctx: StepContext) -> bool:
        limits_on = (
            self._settings.max_ai_attempts_per_step > 0
            and self._settings.max_ai_attempts_per_run > 0
        )
        return (
            limits_on and bool(self._providers) and ctx.step.action in heal_verify.SUPPORTED_ACTIONS
        )

    def supports_popup(self) -> bool:
        return bool(self._providers) and self._settings.max_ai_attempts_per_step > 0

    # --- selector mode -------------------------------------------------------------------

    async def heal_selector(
        self, ctx: StepContext, perform: PerformAttempt, attempts: list[Attempt]
    ) -> tuple[StepResult | None, Failure | None]:
        try:
            pruned = await self._prune_step(ctx)
        except Rejection as rejection:
            await self._log_unasked(ctx, HealKind.SELECTOR, rejection.reason, attempts)
            return None, None
        await self._capture(ctx, pruned, MODE_SELECTOR)
        excluded: set[int] = set()
        for _ in range(self._max_rounds):
            lines = _lines(pruned, excluded, ctx.state.secrets)
            if not lines:
                break
            ai_round = await self._ask(ctx, heal_prompt.selector_prompt(ctx, lines, excluded))
            result = await self._try_pick(ctx, ai_round, pruned, excluded, attempts, perform)
            if result is not None or ai_round.answer is None:
                return result, None
            if _said_no_match(ai_round):
                # Asking again gets the same answer and only burns the heal budget.
                return None, StepFailure(NO_MATCH_MESSAGE)
        return None, None

    async def _try_pick(
        self,
        ctx: StepContext,
        ai_round: _Round,
        pruned: PrunedPage,
        excluded: set[int],
        attempts: list[Attempt],
        perform: PerformAttempt,
    ) -> StepResult | None:
        """None means the pick was rejected and the caller may ask again."""
        if ai_round.answer is None:
            await self._reject(ctx, ai_round, HealKind.SELECTOR, REASON_PROVIDER_ERROR, attempts)
            return None
        try:
            selector = await self._verified_selector(ctx, ai_round, pruned, excluded)
        except Rejection as rejection:
            await self._reject(ctx, ai_round, HealKind.SELECTOR, rejection.reason, attempts)
            excluded.add(ai_round.answer.element)
            return None
        ai_round.selector = selector
        result, failure = await perform(selector, ai_round.heal_id)
        if result is not None:
            await self._save_selector_heal(ctx, ai_round)
            return result
        # The pick was verified, but the action itself can fail after it already had side
        # effects (a click that fired, text that was typed). The next pick runs on that page.
        reason = f"action failed: {_short(str(failure), ctx.state.secrets)}"
        await self._reject(ctx, ai_round, HealKind.SELECTOR, reason, attempts, log_attempt=False)
        excluded.add(ai_round.answer.element)
        return None

    async def _verified_selector(
        self, ctx: StepContext, ai_round: _Round, pruned: PrunedPage, excluded: set[int]
    ) -> str:
        assert ai_round.answer is not None
        element = _picked(ai_round, pruned, excluded, ctx.state.secrets)
        credential_host = _credential_host(ctx)
        frame = await _target_frame(ctx)
        return await heal_verify.verify_target(
            actions.scope(ctx),
            element,
            action=ctx.step.action,
            resolved=ctx.resolved,
            credential_host=credential_host,
            confidence=ai_round.answer.confidence,
            minimum_confidence=self._settings.heal_min_confidence,
            timeout_ms=ctx.timeout_ms,
            original_selectors=[s for s in [ctx.step.selector, *ctx.step.fallback_selectors] if s],
            previous_form=ctx.state.last_form,
            frame_host=_host_of(frame),
        )

    async def _prune_step(self, ctx: StepContext) -> PrunedPage:
        frame = await _target_frame(ctx)
        elements = await pruner.collect_snapshot(ctx.page, only=frame)
        intent = PruneIntent(
            action=ctx.step.action.value,
            intent=ctx.step.intent,
            hint=ctx.step.selector or "",
        )
        pruned = pruner.prune(elements, intent, self._settings)
        if not pruned.elements:
            raise Rejection("no candidate elements on the page")
        return pruned

    # --- popup mode ----------------------------------------------------------------------

    async def heal_modal(self, ctx: StepContext, attempts: list[Attempt]) -> bool:
        """Ask the AI to close a popup the simple close could not.

        Reads only the main frame: popups and the detect/close selectors that are saved for later
        runs are page-level, so a popup inside an iframe is not handled here.
        """
        if not self.supports_popup():
            return False
        elements = await pruner.collect_snapshot(ctx.page, only=ctx.page.main_frame)
        if not any(item.in_dialog and item.visible for item in elements):
            return False
        pruned = pruner.prune(
            elements, PruneIntent("click", MODAL_INTENT, dialog_only=True), self._settings
        )
        await self._capture(ctx, pruned, MODE_POPUP)
        excluded: set[int] = set()
        for _ in range(self._max_rounds):
            lines = _lines(pruned, excluded, ctx.state.secrets)
            if not lines:
                break
            ai_round = await self._ask(ctx, heal_prompt.modal_prompt(ctx, lines, excluded))
            if await self._try_close(ctx, ai_round, pruned, excluded, attempts):
                return True
            if ai_round.answer is None or _said_no_match(ai_round):
                return False
        return False

    async def _try_close(
        self,
        ctx: StepContext,
        ai_round: _Round,
        pruned: PrunedPage,
        excluded: set[int],
        attempts: list[Attempt],
    ) -> bool:
        if ai_round.answer is None:
            await self._reject(ctx, ai_round, HealKind.MODAL, REASON_PROVIDER_ERROR, attempts)
            return False
        try:
            element = _picked(ai_round, pruned, excluded, ctx.state.secrets)
            ai_round.selector = await heal_verify.verify_close_button(
                ctx.page,
                element,
                confidence=ai_round.answer.confidence,
                minimum_confidence=self._settings.heal_min_confidence,
                timeout_ms=ctx.timeout_ms,
                frame_host=_host_of(ctx.page.main_frame),
            )
            detect = await heal_verify.dialog_selector_for(
                ctx.page, ai_round.selector, ctx.timeout_ms
            )
            await self._click_and_confirm(ctx, ai_round.selector, detect)
        except Rejection as rejection:
            await self._reject(ctx, ai_round, HealKind.MODAL, rejection.reason, attempts)
            excluded.add(ai_round.answer.element)
            return False
        await self._save_modal_heal(ctx, ai_round, detect)
        attempts.append(_attempt(KIND_AI_MODAL, ai_round, RESULT_CLOSED))
        return True

    async def _click_and_confirm(self, ctx: StepContext, close: str, detect: str) -> None:
        timeout = self._settings.modal_dismiss_timeout_ms
        popup = ctx.page.locator(detect).first
        try:
            await ctx.page.locator(close).first.click(timeout=ctx.timeout_ms)
        except PlaywrightError as exc:
            raise Rejection("close button could not be clicked") from exc
        if not await modals.closed(popup, timeout):
            raise Rejection("popup still open after clicking the button")

    # --- AI call -------------------------------------------------------------------------

    async def _ask(self, ctx: StepContext, prompt: Prompt) -> _Round:
        """One budgeted AI call. Raises `HealBudgetExhausted` when no attempt is left."""
        guard = ctx.state.guard
        guard.check_heal(ctx.step.id)
        ai_round = _Round()
        try:
            ai_round.answer = await llm.complete_json(
                prompt.messages, HealAnswer, providers=self._providers, meta=ai_round.meta
            )
        except AppError:
            logger.warning(
                "ai providers failed while healing",
                extra={"run_id": str(ctx.run_id), "step_order": ctx.step.order},
            )
        finally:
            guard.record_heal(ctx.step.id)
            ctx.state.ai_calls += 1
        return ai_round

    # --- evidence and persistence --------------------------------------------------------

    async def _capture(self, ctx: StepContext, pruned: PrunedPage, mode: str) -> None:
        """Screenshot, raw DOM and the pruned list, once per step and mode (N3).

        A popup heal and a selector heal on the same step each keep their own evidence; the
        selector heal's list is the step's main pruned file."""
        if (ctx.step.id, mode) in self._captured:
            return
        self._captured.add((ctx.step.id, mode))
        secrets = ctx.state.secrets
        await artifacts.capture_failure(
            ctx.page,
            ctx.run_dir,
            ctx.step.order,
            secrets=secrets,
            skip_screenshot=ctx.resolved.uses_credential,
        )
        lines = [mask_secrets(item.line, secrets) for item in pruned.elements]
        await artifacts.save_pruned(
            ctx.run_dir,
            ctx.step.order,
            lines,
            pruned.estimated_tokens,
            secrets,
            variant=POPUP_VARIANT if mode == MODE_POPUP else "",
        )

    def _event(
        self, ctx: StepContext, ai_round: _Round, kind: HealKind, verified: bool
    ) -> HealEvent:
        answer, meta = ai_round.answer, ai_round.meta
        secrets = ctx.state.secrets
        old = ctx.step.selector if kind == HealKind.SELECTOR else None
        return HealEvent(
            id=ai_round.heal_id,
            workflow_id=ctx.workflow.id,
            step_id=ctx.step.id,
            run_id=ctx.run_id,
            kind=kind,
            source=HealSource.AI,
            old_selector=mask_secrets(old, secrets) if old else None,
            new_selector=mask_secrets(ai_round.selector, secrets) if ai_round.selector else None,
            chosen_element=ai_round.line,
            reason=_short(answer.reason, ctx.state.secrets) if answer else None,
            confidence=answer.confidence if answer else None,
            provider=meta.provider,
            model=meta.model,
            prompt_tokens=meta.prompt_tokens,
            completion_tokens=meta.completion_tokens,
            verified=verified,
        )

    async def _reject(
        self,
        ctx: StepContext,
        ai_round: _Round,
        kind: HealKind,
        reason: str,
        attempts: list[Attempt],
        *,
        log_attempt: bool = True,
    ) -> None:
        event = self._event(ctx, ai_round, kind, verified=False)
        event.rejected_reason = reason
        async with self._factory() as session, session.begin():
            session.add(event)
        logger.warning(
            "ai answer rejected",
            extra={"run_id": str(ctx.run_id), "step_order": ctx.step.order, "reason": reason},
        )
        if log_attempt:
            attempt_kind = KIND_AI_HEAL if kind == HealKind.SELECTOR else KIND_AI_MODAL
            attempts.append(_attempt(attempt_kind, ai_round, RESULT_REJECTED, reason))

    async def _log_unasked(
        self, ctx: StepContext, kind: HealKind, reason: str, attempts: list[Attempt]
    ) -> None:
        """Healing could not even start (nothing to choose from); no AI call was spent."""
        ai_round = _Round()
        await self._reject(ctx, ai_round, kind, f"{REASON_NOT_ASKED}{reason}", attempts)

    async def _save_selector_heal(self, ctx: StepContext, ai_round: _Round) -> None:
        step, new = ctx.step, ai_round.selector
        assert new is not None
        old = step.selector
        fallbacks = [s for s in [old, *step.fallback_selectors] if s and s != new]
        deduped = list(dict.fromkeys(fallbacks))
        event = self._event(ctx, ai_round, HealKind.SELECTOR, verified=True)
        async with self._factory() as session, session.begin():
            session.add(event)
            await session.flush()
            stored = await session.get(WorkflowStep, step.id, with_for_update=True)
            if stored is not None:
                stored.selector, stored.fallback_selectors = new, deduped
                stored.last_healed_at = datetime.now(UTC)
        step.selector, step.fallback_selectors = new, deduped
        logger.info(
            "step healed",
            extra={
                "run_id": str(ctx.run_id),
                "step_order": step.order,
                "new_selector": mask_secrets(new, ctx.state.secrets),
            },
        )

    async def _save_modal_heal(self, ctx: StepContext, ai_round: _Round, detect: str) -> None:
        close = ai_round.selector
        assert close is not None
        new: dict[str, Any] = {
            "id": str(uuid.uuid4()),
            "detect_selector": detect,
            "close_selector": close,
            "heal_id": str(ai_round.heal_id),
            "created_at": datetime.now(UTC).isoformat(),
        }
        event = self._event(ctx, ai_round, HealKind.MODAL, verified=True)
        async with self._factory() as session, session.begin():
            stored = await session.get(Workflow, ctx.workflow.id, with_for_update=True)
            current = stored.modal_handlers if stored is not None else ctx.workflow.modal_handlers
            handlers, kept = with_handler(current, new)
            event.modal_handler_id = uuid.UUID(str(kept["id"]))
            session.add(event)
            await session.flush()
            if stored is not None:
                stored.modal_handlers = handlers
        ctx.workflow.modal_handlers = handlers


def with_handler(
    handlers: list[dict[str, Any]], new: dict[str, Any]
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Add a learned popup handler unless the same detect/close pair is already saved.

    Returns the new list (oldest dropped past `MAX_MODAL_HANDLERS`) and the handler that now
    stands for this fix, which is the existing one when the pair was already known."""
    pair = (new["detect_selector"], new["close_selector"])
    for existing in handlers:
        if (existing.get("detect_selector"), existing.get("close_selector")) == pair:
            return list(handlers), existing
    return [*handlers, new][-MAX_MODAL_HANDLERS:], new


def _attempt(kind: str, ai_round: _Round, result: str, reason: str | None = None) -> Attempt:
    entry: Attempt = {
        "kind": kind,
        "heal_id": str(ai_round.heal_id),
        "selector": ai_round.selector,
        "result": result,
    }
    if reason:
        entry["reason"] = reason
    return entry


def _said_no_match(ai_round: _Round) -> bool:
    return ai_round.answer is not None and ai_round.answer.element == heal_prompt.NO_MATCH


def _host_of(frame: Frame) -> str:
    """Host of the frame's document, as the live element reports it; empty for about:/srcdoc."""
    return (urlsplit(frame.url).hostname or "").lower()


def _lines(pruned: PrunedPage, excluded: set[int], secrets: set[str]) -> str:
    """The numbered lines still on offer, with any known secret masked. Empty when none are."""
    return "\n".join(
        mask_secrets(item.line, secrets) for item in pruned.elements if item.number not in excluded
    )


def _picked(
    ai_round: _Round, pruned: PrunedPage, excluded: set[int], secrets: set[str]
) -> pruner.SnapshotElement:
    assert ai_round.answer is not None
    number = ai_round.answer.element
    if number == heal_prompt.NO_MATCH:
        raise Rejection("the model found no matching element")
    if number in excluded:
        raise Rejection(f"element {number} was already rejected")
    element = pruned.element(number)
    if element is None:
        raise Rejection(f"element {number} is not in the list")
    line = next(item.line for item in pruned.elements if item.number == number)
    ai_round.line = mask_secrets(line, secrets)
    return element


def _credential_host(ctx: StepContext) -> str | None:
    if ctx.credential is None:
        return None
    return (urlsplit(ctx.credential.site_url).hostname or "").lower() or None


async def _target_frame(ctx: StepContext) -> Frame:
    """The step's own frame through its `frame_selector`; the main frame when it has none."""
    selector = ctx.step.frame_selector or ctx.state.frame_selector
    if not selector:
        return ctx.page.main_frame
    try:
        handle = await ctx.page.locator(selector).first.element_handle(timeout=ctx.timeout_ms)
        frame = await handle.content_frame() if handle else None
    except PlaywrightError as exc:
        raise Rejection("the step's frame was not found") from exc
    if frame is None:
        raise Rejection("the step's frame was not found")
    return frame
