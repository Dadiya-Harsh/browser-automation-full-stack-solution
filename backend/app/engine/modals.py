"""Generic "close the popup in the way" helper. No AI: visible dialogs and common close controls."""

import logging
import re
from dataclasses import dataclass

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


async def _closed(dialog: Locator, timeout_ms: int) -> bool:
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
        if await _closed(dialog, timeout_ms):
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
    if await _closed(dialog, timeout_ms):
        return DismissResult(OUTCOME_CLOSED, ESCAPE_KEY)
    return DismissResult(OUTCOME_FAILED)
