"""Healer bookkeeping that needs no portal: masking, handler list, capture per mode, order."""

import dataclasses
import uuid
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from playwright.async_api import Page, async_playwright

from app.config import Settings, get_settings
from app.engine import actions, healer, pruner, steps
from app.engine.heal_prompt import HealAnswer
from app.engine.healer import AiHealer, _picked, _Round, with_handler
from app.engine.pruner import PrunedPage, PruneIntent, SnapshotElement
from app.engine.step_types import ResolvedStep, StepContext, StepResult
from app.models.enums import HealKind, StepAction, StepStatus

SECRET = "hunter2-secret"


def _healer(settings: Settings | None = None) -> AiHealer:
    return AiHealer(None, settings or get_settings())  # type: ignore[arg-type]


def _pruned(*elements: SnapshotElement) -> PrunedPage:
    return pruner.prune(list(elements), PruneIntent("fill", "field"), get_settings())


def _ctx(secrets: set[str]) -> Any:
    return SimpleNamespace(
        workflow=SimpleNamespace(id=uuid.uuid4()),
        step=SimpleNamespace(id=uuid.uuid4(), selector="#old", order=3),
        run_id=uuid.uuid4(),
        state=SimpleNamespace(secrets=secrets),
    )


def test_a_secret_in_the_chosen_line_or_reason_is_not_stored() -> None:
    pruned = _pruned(SnapshotElement(ref=0, tag="input", id="f", placeholder=SECRET))
    ai_round = _Round(answer=HealAnswer(element=1, confidence=0.9, reason=f"it holds {SECRET}"))
    secrets = {SECRET}

    _picked(ai_round, pruned, set(), secrets)
    event = _healer()._event(_ctx(secrets), ai_round, HealKind.SELECTOR, verified=False)

    assert ai_round.line is not None and SECRET not in ai_round.line
    assert SECRET not in (event.chosen_element or "")
    assert SECRET not in (event.reason or "")


def _handler(detect: str, close: str) -> dict[str, Any]:
    return {"id": str(uuid.uuid4()), "detect_selector": detect, "close_selector": close}


def test_a_learned_handler_already_saved_is_not_added_twice() -> None:
    first = _handler("#d", "#c")

    handlers, kept = with_handler([first], _handler("#d", "#c"))

    assert handlers == [first] and kept is first


def test_the_handler_list_is_capped_and_drops_the_oldest() -> None:
    handlers: list[dict[str, Any]] = []
    for number in range(healer.MAX_MODAL_HANDLERS + 3):
        handlers, _ = with_handler(handlers, _handler(f"#d{number}", "#c"))

    assert len(handlers) == healer.MAX_MODAL_HANDLERS
    assert handlers[0]["detect_selector"] == "#d3"


@pytest.mark.browser
async def test_selector_heal_evidence_is_kept_after_a_popup_heal_on_the_same_step(
    tmp_path: Path,
) -> None:
    popup = _pruned(SnapshotElement(ref=0, tag="button", id="later", text="Later"))
    fields = _pruned(SnapshotElement(ref=0, tag="input", id="email-field", name="email"))
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch()
        try:
            page: Page = await browser.new_page()
            await page.set_content("<p>x</p>")
            ctx = SimpleNamespace(
                step=SimpleNamespace(id=uuid.uuid4(), order=4),
                page=page,
                run_dir=tmp_path,
                state=SimpleNamespace(secrets=set()),
                resolved=ResolvedStep(),
            )
            ai = _healer()
            await ai._capture(ctx, popup, healer.MODE_POPUP)  # type: ignore[arg-type]
            await ai._capture(ctx, fields, healer.MODE_SELECTOR)  # type: ignore[arg-type]
            await ai._capture(ctx, fields, healer.MODE_SELECTOR)  # type: ignore[arg-type]
        finally:
            await browser.close()

    assert "email-field" in (tmp_path / "step-4-pruned.json").read_text()
    assert "later" in (tmp_path / "step-4-pruned-popup.json").read_text()


def _step_ctx(settings: Settings) -> StepContext:
    step = SimpleNamespace(
        id=uuid.uuid4(),
        order=2,
        action=StepAction.CLICK,
        selector="#a",
        fallback_selectors=[],
        intent="x",
    )
    return StepContext(
        uuid.uuid4(),
        SimpleNamespace(modal_handlers=[{"detect_selector": "#d", "close_selector": "#c"}]),  # type: ignore[arg-type]
        step,  # type: ignore[arg-type]
        SimpleNamespace(),  # type: ignore[arg-type]
        settings=settings,
        state=SimpleNamespace(secrets=set()),  # type: ignore[arg-type]
    )


async def test_learned_handlers_wait_for_a_failed_attempt_and_then_clear_the_popup(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls = {"handler": 0, "action": 0}

    async def handler_closes(ctx: StepContext, attempts: list[Any]) -> bool:
        calls["handler"] += 1
        return True

    async def blocked_once(ctx: StepContext) -> StepResult:
        calls["action"] += 1
        if calls["action"] == 1:
            raise steps.StepFailure("blocked")
        return StepResult(status=StepStatus.PASSED)

    monkeypatch.setattr(steps, "_close_learned_popup", handler_closes)
    monkeypatch.setitem(actions.ACTIONS, StepAction.CLICK, blocked_once)
    ctx = _step_ctx(get_settings())

    passed = await steps._run(dataclasses.replace(ctx), [])
    assert passed[0] is not None and (calls["action"], calls["handler"]) == (2, 1)

    calls.update(handler=0, action=10)
    clean = await steps._run(dataclasses.replace(ctx), [])
    assert clean[0] is not None and (calls["action"], calls["handler"]) == (11, 0)


def test_the_seeded_steps_run_in_one_order_on_both_portal_versions() -> None:
    from app.services.seed_demo import SUCCESS_SELECTOR, demo_steps

    seeded = demo_steps()
    intents = [step.intent for step in seeded]

    assert [step.order for step in seeded] == list(range(1, len(seeded) + 1))
    # v2 shows the phone on step 2 and v1 on step 1, so no single position serves both.
    assert not any("phone" in intent.lower() for intent in intents)
    assert intents.index("Date of birth field") + 1 == intents.index("Next button on step 1")
    last = seeded[-1]
    assert last.action == StepAction.ASSERT_TEXT
    assert last.selector == SUCCESS_SELECTOR
    assert {"#success-message", "#save-confirmation"} <= set(
        SUCCESS_SELECTOR.replace(",", " ").split()
    )
