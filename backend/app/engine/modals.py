"""Generic "close the popup in the way" helper. No AI: visible dialogs and common close controls."""

import logging
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from playwright.async_api import Error as PlaywrightError
from playwright.async_api import Locator, Page

logger = logging.getLogger(__name__)

DIALOG_SELECTOR = "[role=dialog], [role=alertdialog], [aria-modal=true], dialog[open]"
CLOSE_LABEL_PATTERN = re.compile(
    r"^\s*(accept( all)?|agree|ok|okay|close|dismiss|got it|no,? thanks|not now|[x×✕✖])\s*$",
    re.IGNORECASE,
)
CLOSE_ARIA_SELECTOR = "[aria-label*=close i], [aria-label*=dismiss i], [data-dismiss], .close"
ESCAPE_KEY = "Escape"
# Wording of controls that accept, subscribe, buy or submit: not a popup's close button.
COMMIT_WORDING = re.compile(
    r"subscribe|sign\s*-?up|\bbuy\b|purchase|check\s*-?out|order now|\bclaim\b|upgrade|"
    r"install|download|free trial|donate|get started|join now",
    re.IGNORECASE,
)
# Commit wording is forgiven only where the name negates it right there ("don't upgrade"). A
# dismissal phrase elsewhere in the name proves nothing: "Close and subscribe", "Skip, download
# now" and "Not now - buy" still accept the offer.
NEGATED_COMMIT = re.compile(
    r"\b(?:don['’]?t|do\s+not)\s+(?:" + COMMIT_WORDING.pattern + ")", re.IGNORECASE
)
CLOSE_CONTROL_TAGS = frozenset({"button", "a", "summary"})
CLOSE_CONTROL_INPUT_TYPES = frozenset({"button", "reset", "image"})
CLOSE_CONTROL_INFO_SCRIPT = """(el, dialog) => {
  const form = el.closest('form');
  const box = el.closest(dialog);
  return {
    tag: el.tagName.toLowerCase(),
    type: (el.getAttribute('type') || '').toLowerCase(),
    role: (el.getAttribute('role') || '').toLowerCase(),
    names: [el.getAttribute('aria-label') || '', el.innerText || '', el.value || '',
      el.getAttribute('title') || ''],
    submits: el.matches('input[type=submit],input[type=image]')
      || (el.tagName === 'BUTTON' && !!el.form && el.type === 'submit'),
    // A form that merely wraps the popup is fine; a form inside it (or with no popup) is not.
    in_other_form: !!form && (!box || (form !== box && box.contains(form))),
  };
}"""

OUTCOME_CLOSED = "closed"
OUTCOME_NO_MODAL = "no_modal"
OUTCOME_FAILED = "failed"


@dataclass(frozen=True)
class DismissResult:
    outcome: str
    selector: str | None = None


async def _visible_dialog(page: Page) -> Locator | None:
    dialogs = page.locator(DIALOG_SELECTOR)
    for index in range(await dialogs.count()):
        candidate = dialogs.nth(index)
        if await candidate.is_visible():
            return candidate
    return None


def _close_controls(dialog: Locator) -> list[tuple[str, Locator]]:
    return [
        ("role=button[close-label]", dialog.get_by_role("button", name=CLOSE_LABEL_PATTERN)),
        (CLOSE_ARIA_SELECTOR, dialog.locator(CLOSE_ARIA_SELECTOR)),
    ]


async def closed(dialog: Locator, timeout_ms: int) -> bool:
    try:
        await dialog.wait_for(state="hidden", timeout=timeout_ms)
    except PlaywrightError:
        return False
    return True


async def _click_close_control(dialog: Locator, timeout_ms: int) -> str | None:
    for label, control in _close_controls(dialog):
        if await control.count() == 0:
            continue
        try:
            await control.first.click(timeout=timeout_ms)
        except PlaywrightError:
            logger.debug("close control not clickable", extra={"control": label})
            continue
        if await closed(dialog, timeout_ms):
            return label
    return None


async def dismiss_modal(page: Page, *, timeout_ms: int, hint: str | None = None) -> DismissResult:
    """Close a visible blocking dialog. `hint` is a selector tried first (the step's own)."""
    if hint:
        target = page.locator(hint).first
        if await target.count() and await target.is_visible():
            try:
                await target.click(timeout=timeout_ms)
            except PlaywrightError:
                logger.debug("hinted close control not clickable", extra={"selector": hint})
            else:
                return DismissResult(OUTCOME_CLOSED, hint)
    dialog = await _visible_dialog(page)
    if dialog is None:
        return DismissResult(OUTCOME_NO_MODAL)
    used = await _click_close_control(dialog, timeout_ms)
    if used is not None:
        return DismissResult(OUTCOME_CLOSED, used)
    await page.keyboard.press(ESCAPE_KEY)
    if await closed(dialog, timeout_ms):
        return DismissResult(OUTCOME_CLOSED, ESCAPE_KEY)
    return DismissResult(OUTCOME_FAILED)


def commits_offer(name: str) -> bool:
    """True when a control's name accepts or submits an offer, ignoring commit words it negates
    ("No thanks, don't upgrade")."""
    return bool(COMMIT_WORDING.search(NEGATED_COMMIT.sub(" ", name)))


def _is_plain_control(info: Mapping[str, Any]) -> bool:
    if info["tag"] in CLOSE_CONTROL_TAGS or info["role"] in {"button", "link"}:
        return True
    return info["tag"] == "input" and info["type"] in CLOSE_CONTROL_INPUT_TYPES


async def replay_problem(control: Locator, timeout_ms: int) -> str | None:
    """Why a saved close control must not be clicked now, or None when it still looks safe.

    The page may have changed since the handler was learned, so the selector can now point at
    a submit button or an offer's accept button."""
    info = await control.evaluate(CLOSE_CONTROL_INFO_SCRIPT, DIALOG_SELECTOR, timeout=timeout_ms)
    if not _is_plain_control(info):
        return f"not a button or link: <{info['tag']}>"
    if info["submits"]:
        return "it submits a form"
    if info["in_other_form"]:
        return "it sits in a form that is not the popup's wrapper"
    # Every name is judged: an aria-label of "Close" must not hide visible "Subscribe" text.
    if any(commits_offer(str(name)) for name in info["names"]):
        return "its wording accepts or submits an offer"
    return None


async def close_with_handlers(
    page: Page, handlers: Sequence[Mapping[str, Any]], *, timeout_ms: int
) -> str | None:
    """Close a popup the workflow already learned to close; returns the close selector used.

    No waiting for a popup to appear: a handler only fires when its popup is visible right now.
    """
    for handler in handlers:
        detect, close = handler.get("detect_selector"), handler.get("close_selector")
        if not isinstance(detect, str) or not isinstance(close, str):
            continue
        popup = page.locator(detect).first
        if not (await popup.count() and await popup.is_visible()):
            continue
        control = page.locator(close).first
        try:
            if not await control.count():
                logger.warning(
                    "learned popup close control is gone", extra={"close_selector": close}
                )
                continue
            problem = await replay_problem(control, timeout_ms)
            if problem is None:
                await control.click(timeout=timeout_ms)
        except PlaywrightError:
            logger.warning("learned popup handler failed", extra={"close_selector": close})
            continue
        if problem is not None:
            logger.warning(
                "learned popup handler skipped",
                extra={"close_selector": close, "reason": problem},
            )
            continue
        if await closed(popup, timeout_ms):
            return close
    return None
