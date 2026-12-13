"""DOM pruner: a page snapshot in, a short numbered element list for the LLM out.

The ranking and rendering are pure (no browser, no AI, no I/O) so they run on saved JSON.
`collect_snapshot` is the only part that touches Playwright: it runs one script per frame and
returns plain data. Page text is untrusted: it is only ever quoted as data, never interpreted.
"""

import json
import logging
import math
import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from urllib.parse import urlsplit

from playwright.async_api import Error as PlaywrightError
from playwright.async_api import Frame, Page

from app.config import Settings

logger = logging.getLogger(__name__)

CHARS_PER_TOKEN = 4
MAX_ELEMENTS_PER_FRAME = 1500
# Raw text longer than this is cut when parsing, long before any budget applies.
RAW_TEXT_LIMIT = 500
TRUNCATION_MARK = "..."
SAFE_TAG = re.compile(r"^[a-z][a-z0-9-]{0,30}$")
FALLBACK_TAG = "element"
# Tags whose visible text is user or profile data (typed values, option lists). Never sent on.
NO_TEXT_TAGS = frozenset({"textarea", "select"})
# Custom widgets (rich editors, styled dropdowns) hold the same data under a role, not a tag.
NO_TEXT_ROLES = frozenset({"textbox", "searchbox", "spinbutton", "combobox", "listbox", "option"})

# Ranking weights. Intent overlap decides most; the type boost keeps a matching control ahead of
# a label that merely shares a word.
WEIGHT_WORD_OVERLAP = 3
WEIGHT_TYPE_MATCH = 5
WEIGHT_INTERACTIVE = 1
WEIGHT_CONTEXT_OVERLAP = 1

INTERACTIVE_TAGS = frozenset({"input", "select", "textarea", "button", "a"})
INTERACTIVE_ROLES = frozenset(
    {
        "button",
        "link",
        "checkbox",
        "radio",
        "combobox",
        "textbox",
        "searchbox",
        "spinbutton",
        "tab",
        "option",
        "menuitem",
    }
)
KEPT_TAGS = INTERACTIVE_TAGS | {"label", "legend", "h1", "h2", "h3", "h4"}
TEXT_INPUT_BLOCKED_TYPES = frozenset(
    {"checkbox", "radio", "submit", "button", "reset", "image", "file", "hidden"}
)
BUTTON_INPUT_TYPES = frozenset({"submit", "button", "reset", "image"})
STOP_WORDS = frozenset({"the", "a", "an", "of", "to", "in", "on", "for", "and", "or", "is", "it"})
WORD_PATTERN = re.compile(r"[a-z0-9]{2,}")
CAMEL_BOUNDARY = re.compile(r"(?<=[a-z0-9])(?=[A-Z])")
WHITESPACE = re.compile(r"\s+")
CONTROL_CHARS = re.compile(r"[\x00-\x1f\x7f]")

TEXT_ENTRY_ROLES = frozenset({"textbox", "searchbox", "spinbutton"})
# `role` is a space separated token list; a browser uses the first token it supports.
KNOWN_ROLES = INTERACTIVE_ROLES | NO_TEXT_ROLES

ACTION_FILL = frozenset({"fill", "type", "input"})
ACTION_SELECT = frozenset({"select", "select_option"})
ACTION_CLICK = frozenset({"click", "submit", "press"})
ACTION_CHECK = frozenset({"check", "uncheck"})
ACTION_UPLOAD = frozenset({"upload", "upload_file"})


@dataclass(frozen=True)
class SnapshotElement:
    """One element as read from the page. Every field is untrusted text."""

    ref: int
    tag: str
    frame: int = 0
    id: str = ""
    name: str = ""
    type: str = ""
    role: str = ""
    aria_label: str = ""
    placeholder: str = ""
    label: str = ""
    text: str = ""
    option_count: int = 0
    test_id: str = ""
    href_host: str = ""
    context: str = ""
    css_path: str = ""
    visible: bool = True
    in_dialog: bool = False
    editable: bool = False


@dataclass(frozen=True)
class PruneIntent:
    """What the step is trying to do. `hint` is the old selector or any extra words to match."""

    action: str
    intent: str = ""
    hint: str = ""
    dialog_only: bool = False


@dataclass(frozen=True)
class PrunedElement:
    number: int
    element: SnapshotElement
    line: str
    score: int


@dataclass(frozen=True)
class PrunedPage:
    """The numbered list plus the number-to-element map the healer needs."""

    elements: tuple[PrunedElement, ...] = ()
    candidates: int = 0
    estimated_tokens: int = 0
    by_number: Mapping[int, SnapshotElement] = field(default_factory=dict)

    @property
    def text(self) -> str:
        return "\n".join(item.line for item in self.elements)

    @property
    def dropped(self) -> int:
        return self.candidates - len(self.elements)

    def element(self, number: int) -> SnapshotElement | None:
        return self.by_number.get(number)


def _clean(value: object, limit: int = RAW_TEXT_LIMIT) -> str:
    if not isinstance(value, str):
        return ""
    collapsed = WHITESPACE.sub(" ", CONTROL_CHARS.sub(" ", value)).strip()
    return collapsed[:limit]


def _host(value: object) -> str:
    if not isinstance(value, str):
        return ""
    try:
        return (urlsplit(value.strip()).hostname or "")[:RAW_TEXT_LIMIT]
    except ValueError:
        return ""


def _int(value: object, default: int) -> int:
    # bool is an int subclass; a JSON `true` must not become ref 1.
    return value if isinstance(value, int) and not isinstance(value, bool) else default


def _flag(value: object, default: bool) -> bool:
    return value if isinstance(value, bool) else default


def primary_role(value: object) -> str:
    """The role the browser would apply: the first known token, else the first token."""
    tokens = _clean(value).lower().split(" ")
    return next((token for token in tokens if token in KNOWN_ROLES), tokens[0])


def _holds_user_data(tag: str, role: str, editable: bool) -> bool:
    return editable or tag in NO_TEXT_TAGS or role in NO_TEXT_ROLES


def parse_snapshot(raw: Iterable[object]) -> list[SnapshotElement]:
    """Turn the extractor's JSON into elements, ignoring anything that isn't a mapping."""
    elements: list[SnapshotElement] = []
    for index, item in enumerate(raw):
        if not isinstance(item, Mapping):
            continue
        tag = _clean(item.get("tag")).lower()
        role = primary_role(item.get("role"))
        editable = _flag(item.get("editable"), False)
        elements.append(
            SnapshotElement(
                ref=_int(item.get("ref"), index),
                frame=_int(item.get("frame"), 0),
                tag=tag,
                id=_clean(item.get("id")),
                name=_clean(item.get("name")),
                type=_clean(item.get("type")).lower(),
                role=role,
                aria_label=_clean(item.get("aria_label")),
                placeholder=_clean(item.get("placeholder")),
                label=_clean(item.get("label")),
                text="" if _holds_user_data(tag, role, editable) else _clean(item.get("text")),
                option_count=max(_int(item.get("option_count"), 0), 0),
                test_id=_clean(item.get("test_id")),
                href_host=_host(item.get("href")),
                context=_clean(item.get("context")),
                css_path=_clean(item.get("css_path")),
                visible=_flag(item.get("visible"), True),
                in_dialog=_flag(item.get("in_dialog"), False),
                editable=editable,
            )
        )
    return elements


def _words(text: str) -> set[str]:
    spaced = CAMEL_BOUNDARY.sub(" ", text)
    return {word for word in WORD_PATTERN.findall(spaced.lower()) if word not in STOP_WORDS}


def _own_words(element: SnapshotElement) -> set[str]:
    fields = (
        element.id,
        element.name,
        element.aria_label,
        element.placeholder,
        element.label,
        element.text,
        element.test_id,
    )
    return _words(" ".join(fields))


def _is_text_entry(element: SnapshotElement) -> bool:
    if element.tag == "textarea" or element.role in TEXT_ENTRY_ROLES:
        return True
    return element.tag == "input" and element.type not in TEXT_INPUT_BLOCKED_TYPES


def _is_clickable(element: SnapshotElement) -> bool:
    if element.tag in {"button", "a"} or element.role in {"button", "link", "tab", "menuitem"}:
        return True
    return element.tag == "input" and element.type in BUTTON_INPUT_TYPES


def _matches_action(element: SnapshotElement, action: str) -> bool:
    if action in ACTION_FILL:
        return _is_text_entry(element)
    if action in ACTION_SELECT:
        return element.tag == "select" or element.role == "combobox"
    if action in ACTION_CLICK:
        return _is_clickable(element)
    if action in ACTION_CHECK:
        return element.type in {"checkbox", "radio"} or element.role in {"checkbox", "radio"}
    if action in ACTION_UPLOAD:
        return element.tag == "input" and element.type == "file"
    return False


def _is_useful(element: SnapshotElement) -> bool:
    if not element.visible or element.type == "hidden":
        return False
    return element.tag in KEPT_TAGS or element.role in INTERACTIVE_ROLES


def _is_interactive(element: SnapshotElement) -> bool:
    return element.tag in INTERACTIVE_TAGS or element.role in INTERACTIVE_ROLES


def _score(element: SnapshotElement, query: set[str], action: str) -> int:
    score = len(query & _own_words(element)) * WEIGHT_WORD_OVERLAP
    score += len(query & _words(element.context)) * WEIGHT_CONTEXT_OVERLAP
    if _matches_action(element, action):
        score += WEIGHT_TYPE_MATCH
    if _is_interactive(element):
        score += WEIGHT_INTERACTIVE
    return score


def _cut(value: str, limit: int) -> str:
    if len(value) <= limit:
        return value
    return value[: max(limit - len(TRUNCATION_MARK), 0)] + TRUNCATION_MARK


def _field(key: str, value: str, limit: int) -> str:
    # JSON quoting escapes quotes and newlines, so page text can't forge a second line.
    return f"{key}={json.dumps(_cut(value, limit), ensure_ascii=False)}"


def render_line(number: int, element: SnapshotElement, settings: Settings) -> str:
    """One element on one line. Optional fields are added in priority order while they fit."""
    text_limit = settings.pruner_max_text_chars
    tag = element.tag if SAFE_TAG.match(element.tag) else FALLBACK_TAG
    head = f"[{number}] {tag}"
    optional = (
        ("id", element.id),
        ("name", element.name),
        ("type", element.type),
        ("role", element.role),
        ("test_id", element.test_id),
        ("aria_label", element.aria_label),
        ("placeholder", element.placeholder),
        ("label", element.label),
        ("text", element.text),
        ("options", str(element.option_count) if element.option_count else ""),
        ("href_host", element.href_host),
        ("form", element.context),
    )
    line = head
    for key, value in optional:
        if not value:
            continue
        candidate = f"{line} {_field(key, value, text_limit)}"
        if len(candidate) <= settings.pruner_max_line_chars:
            line = candidate
    return line


def estimate_tokens(text: str) -> int:
    return math.ceil(len(text) / CHARS_PER_TOKEN)


def prune(
    elements: Sequence[SnapshotElement], intent: PruneIntent, settings: Settings
) -> PrunedPage:
    """Rank by step intent, keep the best lines inside the token budget, number in page order."""
    candidates = [item for item in elements if _is_useful(item)]
    if intent.dialog_only and any(item.in_dialog for item in candidates):
        candidates = [item for item in candidates if item.in_dialog]

    query = _words(f"{intent.action} {intent.intent} {intent.hint}")
    ranked = sorted(
        enumerate(candidates),
        key=lambda pair: (-_score(pair[1], query, intent.action), pair[0]),
    )

    kept: list[tuple[int, int]] = []
    spent = 0
    for position, element in ranked:
        # A close estimate only; the final lines are re-rendered and re-checked below.
        cost = estimate_tokens(render_line(len(kept) + 1, element, settings) + "\n")
        if spent + cost > settings.pruner_token_budget:
            continue
        kept.append((position, _score(element, query, intent.action)))
        spent += cost

    items = _number_in_page_order(kept, candidates, settings)
    # Renumbering can add a digit to a line, so the greedy estimate above can run slightly over.
    while items and estimate_tokens(_join(items)) > settings.pruner_token_budget:
        kept.pop()
        items = _number_in_page_order(kept, candidates, settings)
    return PrunedPage(
        elements=items,
        candidates=len(candidates),
        estimated_tokens=estimate_tokens(_join(items)),
        by_number={item.number: item.element for item in items},
    )


def _join(items: Sequence[PrunedElement]) -> str:
    return "\n".join(item.line for item in items)


def _number_in_page_order(
    kept: Sequence[tuple[int, int]], candidates: Sequence[SnapshotElement], settings: Settings
) -> tuple[PrunedElement, ...]:
    ordered = sorted(kept, key=lambda pair: pair[0])
    return tuple(
        PrunedElement(
            number=number,
            element=candidates[position],
            line=render_line(number, candidates[position], settings),
            score=score,
        )
        for number, (position, score) in enumerate(ordered, start=1)
    )


EXTRACT_SCRIPT = """
(limit) => {
  const KEPT = 'input,select,textarea,button,a,label,legend,h1,h2,h3,h4,'
    + '[role~=button],[role~=link],[role~=checkbox],[role~=radio],[role~=combobox],'
    + '[role~=textbox],[role~=searchbox],[role~=spinbutton],[role~=tab],[role~=menuitem],'
    + '[role~=option]';
  const DIALOG = '[role~=dialog],[role~=alertdialog],[aria-modal=true],dialog[open]';
  const clip = (value) => (value || '').replace(/\\s+/g, ' ').trim().slice(0, 200);
  const visible = (el) => {
    if (el.closest('[aria-hidden=true],[hidden]')) return false;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0;
  };
  // Editable widgets hold user data: typed text, selected values, option lists.
  const DATA_WIDGETS = 'select,textarea,input,[contenteditable],'
    + '[role~=textbox],[role~=searchbox],[role~=spinbutton],[role~=combobox],'
    + '[role~=listbox],[role~=option]';
  const isDataWidget = (el) => el.isContentEditable || el.matches(DATA_WIDGETS);
  // A label that wraps a control would otherwise carry the control's content in its text.
  const labelText = (node) => {
    const copy = node.cloneNode(true);
    copy.querySelectorAll(DATA_WIDGETS + ',script,style').forEach((child) => child.remove());
    // A detached clone has no layout, so innerText is unreliable; textContent is enough here.
    return clip(copy.textContent);
  };
  const labelOf = (el) => {
    if (el.labels && el.labels.length) return labelText(el.labels[0]);
    const by = el.getAttribute('aria-labelledby');
    const ref = by && document.getElementById(by.split(' ')[0]);
    return ref ? labelText(ref) : '';
  };
  const contextOf = (el) => {
    const scope = el.closest('form,fieldset,' + DIALOG);
    if (!scope) return '';
    const own = scope.getAttribute('aria-label');
    if (own) return clip(own);
    const title = scope.querySelector('legend,h1,h2,h3,h4');
    return title ? labelText(title) : '';
  };
  const pathOf = (el) => {
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && parts.length < 4) {
      const same = node.parentElement
        ? Array.from(node.parentElement.children).filter((c) => c.tagName === node.tagName)
        : [];
      const nth = same.length > 1 ? ':nth-of-type(' + (same.indexOf(node) + 1) + ')' : '';
      parts.unshift(node.tagName.toLowerCase() + nth);
      node = node.parentElement;
    }
    return parts.join(' > ');
  };
  const nodes = Array.from(document.querySelectorAll(KEPT));
  // Typed values and option labels are user data: such widgets send no text (select: a count).
  const textOf = (el) => {
    if (el.matches('input[type=submit],input[type=button]')) return clip(el.value);
    if (isDataWidget(el)) return '';
    // Any element wrapping a widget (a label, a button holding a custom dropdown) is stripped too.
    return el.tagName === 'LABEL' || el.querySelector(DATA_WIDGETS)
      ? labelText(el) : clip(el.innerText);
  };
  const elements = nodes.slice(0, limit).map((el, ref) => ({
    ref,
    tag: el.tagName.toLowerCase(),
    id: el.id || '',
    name: el.getAttribute('name') || '',
    type: el.getAttribute('type') || '',
    role: el.getAttribute('role') || '',
    aria_label: el.getAttribute('aria-label') || '',
    placeholder: el.getAttribute('placeholder') || '',
    label: labelOf(el),
    text: textOf(el),
    option_count: el.tagName === 'SELECT' ? el.options.length : 0,
    test_id: el.getAttribute('data-testid') || '',
    href: el.getAttribute('href') || '',
    context: contextOf(el),
    css_path: pathOf(el),
    visible: visible(el),
    in_dialog: !!el.closest(DIALOG),
    editable: !!el.isContentEditable,
  }));
  return {total: nodes.length, elements};
}
"""


async def _frame_is_rendered(frame: Frame, frame_index: int) -> bool:
    """False for a frame whose <iframe> is hidden or zero-sized, or that vanished mid-check."""
    try:
        owner = await frame.frame_element()
        box = await owner.bounding_box()
        shown = await owner.is_visible()
    except PlaywrightError:
        logger.warning("frame owner not readable for pruning", extra={"frame": frame_index})
        return False
    return shown and box is not None and box["width"] > 0 and box["height"] > 0


def _unpack(raw: object, frame_index: int) -> list[object]:
    if not isinstance(raw, Mapping) or not isinstance(raw.get("elements"), list):
        logger.warning("unexpected extractor output", extra={"frame": frame_index})
        return []
    total = raw.get("total")
    if isinstance(total, int) and total > MAX_ELEMENTS_PER_FRAME:
        logger.warning(
            "frame element cap reached, later elements not read",
            extra={"frame": frame_index, "total": total, "limit": MAX_ELEMENTS_PER_FRAME},
        )
    return list(raw["elements"])


def _is_cross_origin(frame: Frame, page: Page) -> bool:
    # about:blank and about:srcdoc frames inherit their parent's origin.
    if frame.url.startswith("about:"):
        return False
    return _host(frame.url) != _host(page.main_frame.url)


async def collect_snapshot(page: Page, only: Frame | None = None) -> list[SnapshotElement]:
    """Read the main page and its same-host frames. A frame that detaches mid-read is skipped.

    `only` limits the read to one frame (the step's own); `SnapshotElement.frame` is still the
    frame's position in `page.frames`, so it is only meaningful within this one snapshot.

    Cross-origin frames (ads, embeds, third-party widgets) are excluded from a whole-page read:
    their content is attacker-controllable and rarely what a step targets. A frame is read from
    another host only when the caller names it through `only`, which the healer does when the
    step's own `frame_selector` resolves to it.
    """
    collected: list[SnapshotElement] = []
    for frame_index, frame in enumerate(page.frames):
        if only is not None and frame is not only:
            continue
        if only is None and frame is not page.main_frame and _is_cross_origin(frame, page):
            continue
        if frame is not page.main_frame and not await _frame_is_rendered(frame, frame_index):
            continue
        try:
            raw = await frame.evaluate(EXTRACT_SCRIPT, MAX_ELEMENTS_PER_FRAME)
        except PlaywrightError:
            logger.warning("frame not readable for pruning", extra={"frame": frame_index})
            continue
        for element in parse_snapshot(_unpack(raw, frame_index)):
            collected.append(replace(element, frame=frame_index))
    return collected
