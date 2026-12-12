"""One function per step action, all registered in `ACTIONS`.

Each action works on `ctx.selector` (the executor tries the main selector, then each fallback),
reads templates only through `ctx.value` / `ctx.options` (already resolved and checked), and
relies on Playwright's auto-waiting with the step's timeout. Option rules come from the workflow
schemas so validation and execution can't drift apart.
"""

import asyncio
import dataclasses
import logging
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any, Literal, cast
from urllib.parse import urlsplit

from playwright.async_api import FrameLocator, Locator, Page, expect
from playwright.async_api import TimeoutError as PlaywrightTimeoutError

from app.engine.modals import OUTCOME_FAILED, dismiss_modal
from app.engine.step_types import DownloadInfo, ResolvedStep, StepContext, StepFailure, StepResult
from app.models.enums import StepAction, StepStatus
from app.schemas.workflows import ALLOWED_URL_SCHEMES, SELECT_MATCH_VALUES, WAIT_STATES
from app.services import storage

logger = logging.getLogger(__name__)

WaitState = Literal["attached", "detached", "hidden", "visible"]
DEFAULT_WAIT_STATE = "visible"
DEFAULT_SELECT_MATCH = "label"
CUSTOM_OPTION_ROLES = ("option", "menuitemradio", "menuitem")
UNCHECK_VALUES = frozenset({"", "false", "no", "0", "off"})
TEXT_INPUT_TYPES = frozenset({"text", "email", "tel", ""})
PASSWORD_INPUT_TYPE = "password"
DOWNLOADS_SUBDIR = "downloads"
ELEMENT_INFO_SCRIPT = (
    "el => ({tag: el.tagName.toLowerCase(), type: (el.getAttribute('type') || '').toLowerCase(),"
    " host: el.ownerDocument.location.hostname})"
)
TABLE_SCRIPT = """el => {
  const text = (node) => node.innerText.trim();
  const headers = [...el.querySelectorAll('thead th')].map(text);
  const rows = [...el.querySelectorAll('tbody tr')].map(
    (row) => [...row.querySelectorAll('td')].map(text));
  return {headers, rows};
}"""

Action = Callable[[StepContext], Awaitable[StepResult]]


def _passed(ctx: StepContext, **extra: Any) -> StepResult:
    return StepResult(
        status=StepStatus.PASSED,
        used_selector=ctx.selector,
        value_preview=extra.pop("value_preview", ctx.resolved.preview),
        **extra,
    )


def _scope(ctx: StepContext) -> Page | FrameLocator:
    frame = ctx.step.frame_selector or ctx.state.frame_selector
    return ctx.page.frame_locator(frame) if frame else ctx.page


def _locator(ctx: StepContext) -> Locator:
    if not ctx.selector:
        raise StepFailure("this step needs a selector", fatal=True)
    return _scope(ctx).locator(ctx.selector)


def _require_value(ctx: StepContext) -> str:
    if ctx.value is None:
        raise StepFailure("this step needs a value", fatal=True)
    return ctx.value


def _option(ctx: StepContext, key: str) -> str:
    value = ctx.options.get(key)
    if not isinstance(value, str) or not value:
        raise StepFailure(f"option '{key}' is required", fatal=True)
    return value


async def selector_matches(ctx: StepContext) -> int:
    """How many elements `ctx.selector` matches right now, with no waiting."""
    return await _locator(ctx).count()


async def selector_visible(ctx: StepContext, timeout_ms: int) -> bool:
    """Wait up to `timeout_ms` for `ctx.selector` to show; False if it never does."""
    try:
        await _locator(ctx).first.wait_for(state="visible", timeout=timeout_ms)
    except PlaywrightTimeoutError:
        return False
    return True


async def _guard_credential_target(ctx: StepContext, locator: Locator) -> None:
    """Credentials go only into a password or username input on the credential's own host."""
    resolved = ctx.resolved
    if not resolved.uses_credential:
        return
    if resolved.uses_password and resolved.uses_username:
        raise StepFailure("a field can hold the username or the password, not both", fatal=True)
    if ctx.credential is None:
        raise StepFailure("a credential template needs a credential", fatal=True)
    info = await locator.evaluate(ELEMENT_INFO_SCRIPT, timeout=ctx.timeout_ms)
    expected = (urlsplit(ctx.credential.site_url).hostname or "").lower()
    if not expected or str(info["host"]).lower() != expected:
        raise StepFailure(
            "refusing to fill credentials: the page host is not the credential's site", fatal=True
        )
    is_password_field = info["tag"] == "input" and info["type"] == PASSWORD_INPUT_TYPE
    is_username_field = info["tag"] == "input" and info["type"] in TEXT_INPUT_TYPES
    if resolved.uses_password and not is_password_field:
        raise StepFailure("refusing to type the password into a non-password field", fatal=True)
    if resolved.uses_username and not is_username_field:
        raise StepFailure("refusing to type the username into this kind of field", fatal=True)


async def run_goto(ctx: StepContext) -> StepResult:
    url = _option(ctx, "url")
    if urlsplit(url).scheme not in ALLOWED_URL_SCHEMES:
        raise StepFailure("goto needs an http(s) URL", fatal=True)
    await ctx.page.goto(url, timeout=ctx.timeout_ms)
    ctx.state.frame_selector = None
    return _passed(ctx)


async def run_click(ctx: StepContext) -> StepResult:
    await _locator(ctx).click(timeout=ctx.timeout_ms)
    return _passed(ctx)


async def run_fill(ctx: StepContext) -> StepResult:
    value = _require_value(ctx)
    locator = _locator(ctx)
    await _guard_credential_target(ctx, locator)
    await locator.fill(value, timeout=ctx.timeout_ms)
    return _passed(ctx)


async def _select_native(ctx: StepContext, locator: Locator, value: str, match: str) -> None:
    if match == "value":
        await locator.select_option(value=value, timeout=ctx.timeout_ms)
    else:
        await locator.select_option(label=value, timeout=ctx.timeout_ms)


async def _select_custom(ctx: StepContext, locator: Locator, value: str) -> None:
    scope = _scope(ctx)
    options = [scope.get_by_role(role, name=value, exact=True) for role in CUSTOM_OPTION_ROLES]  # type: ignore[arg-type]
    combined = options[0]
    for extra in options[1:]:
        combined = combined.or_(extra)
    await locator.click(timeout=ctx.timeout_ms)
    await combined.first.click(timeout=ctx.timeout_ms)


async def run_select(ctx: StepContext) -> StepResult:
    value = _require_value(ctx)
    match = ctx.options.get("match", DEFAULT_SELECT_MATCH)
    if match not in SELECT_MATCH_VALUES:
        raise StepFailure("option 'match' must be 'label' or 'value'", fatal=True)
    locator = _locator(ctx)
    tag = await locator.evaluate("el => el.tagName.toLowerCase()", timeout=ctx.timeout_ms)
    if tag == "select":
        await _select_native(ctx, locator, value, match)
    else:
        await _select_custom(ctx, locator, value)
    return _passed(ctx)


async def run_check(ctx: StepContext) -> StepResult:
    wanted = (ctx.value or "true").strip().lower() not in UNCHECK_VALUES
    await _locator(ctx).set_checked(wanted, timeout=ctx.timeout_ms)
    return _passed(ctx, value_preview=str(wanted).lower())


def _check_stored_document(artifacts_dir: Path, template_result: str) -> Path:
    """Only files under the documents folder may be uploaded, whatever the template says."""
    documents = (artifacts_dir / storage.DOCUMENTS_SUBDIR).resolve()
    path = Path(template_result).resolve()
    if not path.is_relative_to(documents):
        raise StepFailure("upload files must be stored profile documents", fatal=True)
    if not path.is_file():
        raise StepFailure("the profile file is missing from storage", fatal=True)
    return path


async def run_upload(ctx: StepContext) -> StepResult:
    path = await asyncio.to_thread(
        _check_stored_document, ctx.artifacts_dir, _option(ctx, "file_template")
    )
    await _locator(ctx).set_input_files(path, timeout=ctx.timeout_ms)
    return _passed(ctx, value_preview=path.name)


def _download_target(ctx: StepContext, name: str) -> Path:
    return ctx.run_dir / DOWNLOADS_SUBDIR / str(ctx.step.order) / storage.clean_filename(name)


async def run_download(ctx: StepContext) -> StepResult:
    locator = _locator(ctx)
    async with ctx.page.expect_download(timeout=ctx.timeout_ms) as pending:
        await locator.click(timeout=ctx.timeout_ms)
    download = await pending.value
    target = _download_target(ctx, str(ctx.options.get("save_as") or download.suggested_filename))
    await asyncio.to_thread(target.parent.mkdir, parents=True, exist_ok=True)
    await download.save_as(target)
    size = (await asyncio.to_thread(target.stat)).st_size
    info = DownloadInfo(filename=target.name, path=target, size_bytes=size)
    return _passed(ctx, value_preview=target.name, downloads=[info])


async def run_wait_for(ctx: StepContext) -> StepResult:
    state = ctx.options.get("state", DEFAULT_WAIT_STATE)
    if state not in WAIT_STATES:
        raise StepFailure("option 'state' is not a valid wait state", fatal=True)
    await _locator(ctx).wait_for(state=cast(WaitState, state), timeout=ctx.timeout_ms)
    return _passed(ctx)


async def run_switch_frame(ctx: StepContext) -> StepResult:
    """Later steps resolve inside this frame until a `goto` or another switch_frame."""
    if not ctx.selector:
        raise StepFailure("switch_frame needs the iframe selector", fatal=True)
    body = ctx.page.frame_locator(ctx.selector).locator("body")
    await body.wait_for(state="attached", timeout=ctx.timeout_ms)
    ctx.state.frame_selector = ctx.selector
    return _passed(ctx)


async def run_dismiss_modal(ctx: StepContext) -> StepResult:
    """Passes when nothing is open; fails only when a popup is open and will not close."""
    result = await dismiss_modal(
        ctx.page, timeout_ms=ctx.settings.modal_dismiss_timeout_ms, hint=ctx.selector
    )
    if result.outcome == OUTCOME_FAILED:
        raise StepFailure("a popup is open and could not be closed", fatal=True)
    return _passed(ctx)


def _headers(raw: dict[str, Any]) -> list[str]:
    if raw["headers"]:
        return list(raw["headers"])
    width = len(raw["rows"][0]) if raw["rows"] else 0
    return [f"column_{i + 1}" for i in range(width)]


def _table_rows(raw: dict[str, Any], columns: list[str] | None) -> list[dict[str, str]]:
    headers = _headers(raw)
    wanted = columns or headers
    missing = [name for name in wanted if name not in headers]
    if missing:
        raise StepFailure(f"table has no column {missing}", fatal=True)
    index = {name: headers.index(name) for name in wanted}
    return [{name: row[pos] for name, pos in index.items()} for row in raw["rows"]]


async def run_extract_table(ctx: StepContext) -> StepResult:
    key = _option(ctx, "output_key")
    columns = ctx.options.get("columns")
    locator = _locator(ctx)
    await locator.wait_for(state="visible", timeout=ctx.timeout_ms)
    raw = await locator.evaluate(TABLE_SCRIPT, timeout=ctx.timeout_ms)
    rows = _table_rows(raw, columns if isinstance(columns, list) else None)
    ctx.state.outputs.setdefault(key, []).extend(rows)
    return _passed(
        ctx,
        value_preview=f"{len(rows)} rows",
        output={"output_key": key, "rows": rows},
    )


async def _can_go_next(locator: Locator) -> bool:
    return await locator.count() > 0 and await locator.is_visible() and await locator.is_enabled()


async def _repeat_steps(ctx: StepContext, orders: list[int]) -> None:
    if ctx.run_step is None:
        raise StepFailure("paginate can't repeat steps in this context", fatal=True)
    for order in orders:
        step = ctx.plan_steps.get(order)
        if step is None:
            raise StepFailure(f"repeat_steps refers to missing step {order}", fatal=True)
        sub = dataclasses.replace(
            ctx, step=step, selector=None, resolved=ResolvedStep(), timeout_ms=0
        )
        result = await ctx.run_step(sub)
        if result.status == StepStatus.FAILED:
            raise StepFailure(f"repeated step {order} failed: {result.error}", fatal=True)


async def run_paginate(ctx: StepContext) -> StepResult:
    """Click next until it is gone or disabled, repeating `repeat_steps` on every new page."""
    next_selector = _option(ctx, "next_selector")
    cap = ctx.settings.paginate_max_pages
    requested = ctx.options.get("max_pages")
    max_pages = min(requested, cap) if isinstance(requested, int) else cap
    repeat = [n for n in ctx.options.get("repeat_steps") or [] if isinstance(n, int)]
    next_button = _scope(ctx).locator(next_selector).first
    pages = 1
    while pages < max_pages and await _can_go_next(next_button):
        await next_button.click(timeout=ctx.timeout_ms)
        pages += 1
        await _repeat_steps(ctx, repeat)
    return _passed(ctx, value_preview=f"{pages} pages")


async def run_assert_text(ctx: StepContext) -> StepResult:
    expected = _option(ctx, "expected")
    locator = _locator(ctx)
    await locator.wait_for(state="attached", timeout=ctx.timeout_ms)
    try:
        await expect(locator).to_contain_text(expected, timeout=ctx.timeout_ms)
    except AssertionError as exc:
        raise StepFailure(f"expected text not found: '{expected}'", fatal=True) from exc
    return _passed(ctx)


ACTIONS: dict[StepAction, Action] = {
    StepAction.GOTO: run_goto,
    StepAction.CLICK: run_click,
    StepAction.FILL: run_fill,
    StepAction.SELECT: run_select,
    StepAction.CHECK: run_check,
    StepAction.UPLOAD: run_upload,
    StepAction.DOWNLOAD: run_download,
    StepAction.WAIT_FOR: run_wait_for,
    StepAction.SWITCH_FRAME: run_switch_frame,
    StepAction.DISMISS_MODAL: run_dismiss_modal,
    StepAction.EXTRACT_TABLE: run_extract_table,
    StepAction.PAGINATE: run_paginate,
    StepAction.ASSERT_TEXT: run_assert_text,
}
