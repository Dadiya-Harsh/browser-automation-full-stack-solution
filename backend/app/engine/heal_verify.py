"""Build a selector for the element the AI chose, and verify it before anything uses it.

The AI only picks a number. Code derives the selector from the snapshot's attributes (stable ones
first) and then checks the live page: exactly one match, visible, the same element the snapshot
described, the right kind of element for the action, and credential rules for secret fills.
Every refusal carries a short reason that is stored on the heal event.
"""

import json
import logging
import re
from collections.abc import Callable, Sequence
from dataclasses import asdict, dataclass

from playwright.async_api import ElementHandle, FrameLocator, Locator, Page
from playwright.async_api import Error as PlaywrightError

from app.engine.modals import DIALOG_SELECTOR, commits_offer
from app.engine.pruner import (
    BUTTON_INPUT_TYPES,
    TEXT_ENTRY_ROLES,
    TEXT_INPUT_BLOCKED_TYPES,
    SnapshotElement,
    primary_role,
)
from app.engine.step_types import FormAnchor, ResolvedStep
from app.models.enums import StepAction

logger = logging.getLogger(__name__)

PASSWORD_TYPE = "password"
USERNAME_TYPES = frozenset({"text", "email", "tel", ""})
MAX_ATTRIBUTE_CHARS = 100
SAFE_IDENT = re.compile(r"^[A-Za-z][\w-]*$")
SAFE_TAG = re.compile(r"^[a-z][a-z0-9-]*$")
# The only shape the pruner's `css_path` has: `tag` or `tag:nth-of-type(n)` joined by ` > `. Any
# other text from the page (engine prefixes, quotes, `>>`) is never used as selector text.
CSS_PATH = re.compile(
    r"^[a-z][a-z0-9-]*(:nth-of-type\(\d{1,4}\))?"
    r"( > [a-z][a-z0-9-]*(:nth-of-type\(\d{1,4}\))?)*$"
)
# Framework-generated ids change between renders, so they make poor selectors.
UNSTABLE_ID = re.compile(r":|\d{5,}")
CLICKABLE_TAGS = frozenset({"button", "a", "summary"})
CLICKABLE_ROLES = frozenset(
    {"button", "link", "tab", "menuitem", "menuitemradio", "checkbox", "radio", "switch", "option"}
)
SELECT_ROLES = frozenset({"combobox", "listbox", "button"})
CHECK_ROLES = frozenset({"checkbox", "radio", "switch"})
IMPLICIT_ROLES = {"button": "button", "a": "link"}
# WAI-ARIA roles. A role from the page is only put in a selector when it is one of these, so page
# text can never add engine syntax (`>>`, `]`) to a selector.
ARIA_ROLES = frozenset(
    {
        "alert", "alertdialog", "application", "article", "banner", "button", "cell", "checkbox",
        "columnheader", "combobox", "complementary", "contentinfo", "definition", "dialog",
        "directory", "document", "feed", "figure", "form", "grid", "gridcell", "group", "heading",
        "img", "link", "list", "listbox", "listitem", "log", "main", "marquee", "math", "menu",
        "menubar", "menuitem", "menuitemcheckbox", "menuitemradio", "navigation", "none", "note",
        "option", "presentation", "progressbar", "radio", "radiogroup", "region", "row",
        "rowgroup", "rowheader", "scrollbar", "search", "searchbox", "separator", "slider",
        "spinbutton", "status", "switch", "tab", "table", "tablist", "tabpanel", "term",
        "textbox", "timer", "toolbar", "tooltip", "tree", "treegrid", "treeitem",
    }
)  # fmt: skip
SAME_FORM_SCRIPT = "(el, other) => el.closest('form') === other.closest('form')"
# Attributes are read with getAttribute because a field named `id` or `name` shadows the property.
FORM_ANCHOR_SCRIPT = """el => {
  const form = el.closest('form');
  const doc = el.ownerDocument;
  return {
    path: doc.location.pathname,
    index: form ? [...doc.forms].indexOf(form) : -1,
    form_id: form ? (form.getAttribute('id') || '') : '',
    form_name: form ? (form.getAttribute('name') || '') : '',
  };
}"""
# null when the anchor no longer describes anything on this page.
IN_ANCHOR_FORM_SCRIPT = """(el, anchor) => {
  const doc = el.ownerDocument;
  if (doc.location.pathname !== anchor.path) return null;
  const form = el.closest('form');
  if (anchor.index < 0) return form === null;
  const expected = doc.forms[anchor.index];
  if (!expected || (expected.getAttribute('id') || '') !== anchor.form_id
      || (expected.getAttribute('name') || '') !== anchor.form_name) return null;
  return form === expected;
}"""
ELEMENT_INFO_SCRIPT = """(el, dialog) => ({
  tag: el.tagName.toLowerCase(),
  type: (el.getAttribute('type') || '').toLowerCase(),
  id: el.id || '',
  name: el.getAttribute('name') || '',
  role: el.getAttribute('role') || '',
  editable: !!el.isContentEditable,
  host: el.ownerDocument.location.hostname.toLowerCase(),
  aria_label: el.getAttribute('aria-label') || '',
  title: el.getAttribute('title') || '',
  visible_text: el.innerText || el.value || '',
  in_dialog: !!el.closest(dialog),
  // A <button> with no type inside a form submits it too (el.type defaults to 'submit').
  submits: el.matches('input[type=submit],input[type=image]')
    || (el.tagName === 'BUTTON' && !!el.form && el.type === 'submit'),
  // A form inside the popup (a signup form), as opposed to a <form> that merely wraps the popup.
  in_popup_form: (() => {
    const form = el.closest('form');
    const box = el.closest(dialog);
    return !!(form && box && form !== box && box.contains(form));
  })(),
})"""
SUPPORTED_ACTIONS = frozenset(
    {
        StepAction.CLICK,
        StepAction.FILL,
        StepAction.SELECT,
        StepAction.CHECK,
        StepAction.UPLOAD,
        StepAction.DOWNLOAD,
    }
)

Scope = Page | FrameLocator


class Rejection(Exception):
    """The AI's pick was refused. `reason` is stored on the heal event."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


@dataclass(frozen=True)
class LiveElement:
    tag: str
    type: str
    id: str
    name: str
    role: str
    editable: bool
    host: str
    in_dialog: bool
    submits: bool = False
    in_popup_form: bool = False
    aria_label: str = ""
    title: str = ""
    visible_text: str = ""


def _quoted(value: str) -> str:
    # ensure_ascii=False keeps accented ids and labels matching the page's own characters.
    return json.dumps(value, ensure_ascii=False)


def _usable(value: str) -> bool:
    return bool(value) and len(value) <= MAX_ATTRIBUTE_CHARS and value.isprintable()


def _id_selector(element: SnapshotElement) -> str | None:
    if not _usable(element.id) or UNSTABLE_ID.search(element.id):
        return None
    return f"#{element.id}" if SAFE_IDENT.match(element.id) else f"[id={_quoted(element.id)}]"


def _role_of(element: SnapshotElement) -> str:
    return element.role or IMPLICIT_ROLES.get(element.tag, "")


def _accessible_name(element: SnapshotElement) -> str:
    return element.aria_label or element.label or element.text


def _names_of(element: SnapshotElement) -> tuple[str, ...]:
    """Every name a person could read on the control. An aria-label must not hide visible
    wording, so each one is judged on its own."""
    return (element.aria_label, element.label, element.text)


def candidate_selectors(element: SnapshotElement) -> list[str]:
    """Selectors for the element, best first: test id, id, name, role + name, short CSS path.

    The tag and the CSS path come from the page, so they are used only when they match a strict
    grammar; a value that does not simply yields no selector of that kind."""
    tag = element.tag if SAFE_TAG.fullmatch(element.tag) else ""
    found: list[str | None] = [
        f"[data-testid={_quoted(element.test_id)}]" if _usable(element.test_id) else None,
        _id_selector(element),
        f"{tag}[name={_quoted(element.name)}]" if tag and _usable(element.name) else None,
        f"{tag}[aria-label={_quoted(element.aria_label)}]"
        if tag and _usable(element.aria_label)
        else None,
    ]
    role, name = _role_of(element), _accessible_name(element)
    if role in ARIA_ROLES and _usable(name):
        found.append(f"role={role}[name={_quoted(name)}s]")
    found.append(element.css_path if CSS_PATH.fullmatch(element.css_path) else None)
    return [selector for selector in found if selector]


async def _live(locator: Locator, timeout_ms: int) -> LiveElement:
    raw = await locator.evaluate(ELEMENT_INFO_SCRIPT, DIALOG_SELECTOR, timeout=timeout_ms)
    return LiveElement(**{**raw, "role": primary_role(raw["role"])})


def _same_element(element: SnapshotElement, live: LiveElement) -> bool:
    """The match is the element the snapshot described, not a look-alike elsewhere."""
    checks = (
        element.tag == live.tag,
        element.id == live.id,
        element.name == live.name,
        element.type.lower() == live.type,
    )
    return all(checks)


async def _unique_visible(
    scope: Scope, selector: str, element: SnapshotElement, timeout_ms: int
) -> LiveElement | None:
    locator = scope.locator(selector)
    try:
        if await locator.count() != 1 or not await locator.is_visible():
            return None
        live = await _live(locator, timeout_ms)
    except PlaywrightError:
        logger.debug("candidate selector not usable", extra={"selector": selector})
        return None
    return live if _same_element(element, live) else None


async def find_selector(
    scope: Scope, element: SnapshotElement, timeout_ms: int
) -> tuple[str, LiveElement]:
    """The first candidate selector that matches exactly one visible, identical element."""
    for selector in candidate_selectors(element):
        live = await _unique_visible(scope, selector, element, timeout_ms)
        if live is not None:
            return selector, live
    raise Rejection("no selector matches exactly one visible element")


def _is_text_entry(live: LiveElement) -> bool:
    if live.tag == "textarea" or live.editable or live.role in TEXT_ENTRY_ROLES:
        return True
    return live.tag == "input" and live.type not in TEXT_INPUT_BLOCKED_TYPES


def _is_clickable(live: LiveElement) -> bool:
    if live.tag in CLICKABLE_TAGS or live.role in CLICKABLE_ROLES:
        return True
    return live.tag == "input" and live.type in BUTTON_INPUT_TYPES


def _is_check(live: LiveElement) -> bool:
    return (live.tag == "input" and live.type in {"checkbox", "radio"}) or live.role in CHECK_ROLES


def _is_select(live: LiveElement) -> bool:
    return live.tag in {"select", "button"} or live.role in SELECT_ROLES


_TYPE_RULES: dict[StepAction, Callable[[LiveElement], bool]] = {
    StepAction.CLICK: _is_clickable,
    StepAction.DOWNLOAD: _is_clickable,
    StepAction.FILL: _is_text_entry,
    StepAction.SELECT: _is_select,
    StepAction.CHECK: _is_check,
    StepAction.UPLOAD: lambda live: live.tag == "input" and live.type == "file",
}


def check_type(action: StepAction, live: LiveElement) -> None:
    rule = _TYPE_RULES.get(action)
    if rule is None:
        raise Rejection(f"healing is not supported for {action.value} steps")
    if not rule(live):
        raise Rejection(f"element is not the right kind for {action.value}: <{live.tag}>")


def check_frame_host(live: LiveElement, *, frame_host: str) -> None:
    """The live element must sit in a document on the host of the step's target frame, for every
    action. `frame_host` is required: a caller that cannot name the host cannot verify a pick."""
    if live.host != frame_host:
        raise Rejection("element is on a different host than the step's frame")


def check_credential_rules(
    action: StepAction, live: LiveElement, resolved: ResolvedStep, credential_host: str | None
) -> None:
    """A password goes only into a password input, a username only into a text input, and only
    on the credential's own host. Nothing else may ever be typed into a password input."""
    plain_fill = action == StepAction.FILL and not resolved.uses_credential
    if plain_fill and live.type == PASSWORD_TYPE:
        raise Rejection("refusing to type a non-password value into a password field")
    if not resolved.uses_credential:
        return
    if credential_host is None or live.host != credential_host:
        raise Rejection("page host is not the credential's site")
    if resolved.uses_password and not (live.tag == "input" and live.type == PASSWORD_TYPE):
        raise Rejection("the password may only go into a password input")
    if resolved.uses_username and not (live.tag == "input" and live.type in USERNAME_TYPES):
        raise Rejection("the username may only go into a text input")


def needs_form_anchor(action: StepAction, live: LiveElement, resolved: ResolvedStep) -> bool:
    """Actions that must never run without proof of the form: secrets and submits."""
    if resolved.uses_credential or live.type == PASSWORD_TYPE:
        return True
    return action == StepAction.CLICK and live.submits


async def check_same_form(
    scope: Scope,
    selector: str,
    anchors: Sequence[str],
    timeout_ms: int,
    *,
    previous_form: FormAnchor | None = None,
    sensitive: bool = False,
) -> None:
    """The pick must sit in the same <form> as the step's original target.

    The anchor is the step's old selector or fallbacks when one still matches a single visible
    element, else the form of the previous step that ran. Elements outside any form count as
    one shared container. After a rename the originals usually match nothing, so the previous
    step is the normal anchor. With no anchor at all, a sensitive action (credential, password
    field, submit) is refused; any other is allowed with a warning, since the type,
    visibility and host checks are then the only guard."""
    try:
        same = await _same_form(scope, selector, anchors, previous_form, timeout_ms)
    except PlaywrightError as exc:
        raise Rejection("could not compare the element's form with the original target") from exc
    if same is None:
        if sensitive:
            raise Rejection("no form to compare with, refusing a credential, password or submit")
        logger.warning("no form anchor for a heal, form check skipped")
    elif not same:
        raise Rejection("element is in a different form than the step's original target")


async def _same_form(
    scope: Scope,
    selector: str,
    anchors: Sequence[str],
    previous_form: FormAnchor | None,
    timeout_ms: int,
) -> bool | None:
    picked = await scope.locator(selector).element_handle(timeout=timeout_ms)
    if picked is None:
        return None
    try:
        same = await _same_form_as_originals(scope, picked, anchors, timeout_ms)
        if same is None and previous_form is not None:
            same = await picked.evaluate(IN_ANCHOR_FORM_SCRIPT, asdict(previous_form))
        return same
    finally:
        await picked.dispose()


async def _same_form_as_originals(
    scope: Scope, picked: ElementHandle, anchors: Sequence[str], timeout_ms: int
) -> bool | None:
    """Compare with the first original selector that matches exactly one visible element, so a
    loose selector (a bare `input`) or a stale one on a decoy cannot become the anchor."""
    for anchor in anchors:
        locator = scope.locator(anchor)
        try:
            if await locator.count() != 1 or not await locator.is_visible():
                continue
            return bool(await locator.evaluate(SAME_FORM_SCRIPT, picked, timeout=timeout_ms))
        except PlaywrightError:
            logger.debug(
                "original selector not usable as a form anchor", extra={"selector": anchor}
            )
    return None


async def form_anchor_of(scope: Scope, selector: str, timeout_ms: int) -> FormAnchor | None:
    """The form of the element a step just used; None when it is gone or not a single match."""
    locator = scope.locator(selector)
    try:
        if await locator.count() != 1:
            return None
        raw = await locator.evaluate(FORM_ANCHOR_SCRIPT, timeout=timeout_ms)
    except PlaywrightError:
        logger.debug("could not read the form of the step's element", extra={"selector": selector})
        return None
    return FormAnchor(**raw)


def check_confidence(confidence: float, minimum: float) -> None:
    if confidence < minimum:
        raise Rejection(f"confidence {confidence:.2f} below {minimum:.2f}")


async def verify_target(
    scope: Scope,
    element: SnapshotElement,
    *,
    action: StepAction,
    resolved: ResolvedStep,
    credential_host: str | None,
    confidence: float,
    minimum_confidence: float,
    timeout_ms: int,
    original_selectors: Sequence[str] = (),
    previous_form: FormAnchor | None = None,
    frame_host: str,
) -> str:
    """Return a verified selector for the step's target, or raise `Rejection`.

    `original_selectors` are the step's old selector and fallbacks, and `previous_form` the form
    of the last step that ran; both are ways to find the form the target must be in."""
    check_confidence(confidence, minimum_confidence)
    selector, live = await find_selector(scope, element, timeout_ms)
    check_frame_host(live, frame_host=frame_host)
    check_type(action, live)
    check_credential_rules(action, live, resolved, credential_host)
    await check_same_form(
        scope,
        selector,
        original_selectors,
        timeout_ms,
        previous_form=previous_form,
        sensitive=needs_form_anchor(action, live, resolved),
    )
    return selector


DIALOG_INFO_SCRIPT = """(el, dialog) => {
  const box = el.closest(dialog);
  if (!box) return null;
  return {
    tag: box.tagName.toLowerCase(),
    id: box.id || '',
    role: box.getAttribute('role') || '',
    test_id: box.getAttribute('data-testid') || '',
    aria_label: box.getAttribute('aria-label') || '',
    modal: box.getAttribute('aria-modal') === 'true',
  };
}"""


def _is_button(live: LiveElement) -> bool:
    if live.tag == "button" or live.role == "button":
        return True
    return live.tag == "input" and live.type in BUTTON_INPUT_TYPES


async def verify_close_button(
    page: Page,
    element: SnapshotElement,
    *,
    confidence: float,
    minimum_confidence: float,
    timeout_ms: int,
    frame_host: str,
) -> str:
    """The chosen element must be a visible plain button inside the dialog, matched uniquely.

    A popup's offer is often a form (subscribe, buy). Closing must never submit one, so submit
    buttons, buttons of a form inside the popup and accept/subscribe/buy wording are refused."""
    check_confidence(confidence, minimum_confidence)
    if any(commits_offer(name) for name in _names_of(element)):
        raise Rejection("button wording accepts or submits an offer, not a close")
    selector, live = await find_selector(page, element, timeout_ms)
    check_frame_host(live, frame_host=frame_host)
    if any(commits_offer(name) for name in (live.aria_label, live.visible_text, live.title)):
        raise Rejection("the button's visible text, label or title accepts or submits an offer")
    if not _is_button(live):
        raise Rejection(f"element is not a button: <{live.tag}>")
    if not live.in_dialog:
        raise Rejection("button is not inside the dialog")
    if live.submits:
        raise Rejection("button submits a form, it does not close the popup")
    if live.in_popup_form:
        raise Rejection("button belongs to a form inside the popup")
    return selector


def _dialog_selector(info: dict[str, object]) -> str:
    test_id, dialog_id = str(info["test_id"]), str(info["id"])
    if _usable(test_id):
        return f"[data-testid={_quoted(test_id)}]"
    if _usable(dialog_id) and not UNSTABLE_ID.search(dialog_id):
        return f"#{dialog_id}" if SAFE_IDENT.match(dialog_id) else f"[id={_quoted(dialog_id)}]"
    role = primary_role(info["role"])
    if role in ARIA_ROLES:
        label = str(info["aria_label"])
        extra = f"[aria-label={_quoted(label)}]" if _usable(label) else ""
        return f"[role={_quoted(role)}]{extra}"
    return "dialog[open]" if info["tag"] == "dialog" else "[aria-modal=true]"


async def dialog_selector_for(page: Page, close_selector: str, timeout_ms: int) -> str:
    """A selector for the dialog that holds the close button, to detect the popup later."""
    info = await page.locator(close_selector).evaluate(
        DIALOG_INFO_SCRIPT, DIALOG_SELECTOR, timeout=timeout_ms
    )
    if info is None:
        raise Rejection("close button is not inside a dialog")
    return _dialog_selector(info)
