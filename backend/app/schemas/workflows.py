import re
import uuid
from datetime import datetime
from typing import Any, Self
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.models.enums import RunStatus, StepAction

MAX_NAME_LENGTH = 255
MAX_URL_LENGTH = 2048
MAX_STEPS = 200
MAX_TEXT_LENGTH = 5000
MAX_FALLBACKS = 10
MAX_TIMEOUT_MS = 300_000
DEFAULT_TIMEOUT_MS = 8000
MAX_PAGES_LIMIT = 1000
MAX_COLUMNS = 100
ALLOWED_URL_SCHEMES = ("http", "https")

# The one action that may omit `selector` (docs/API.md, POST /workflows).
SELECTORLESS_ACTIONS = frozenset({StepAction.GOTO})

TEMPLATE_PATTERN = re.compile(r"\{\{(.*?)\}\}", re.DOTALL)
_PATH_SEGMENT = r"[A-Za-z0-9_]+"
_TEMPLATE_PATH = re.compile(rf"^{_PATH_SEGMENT}(\.{_PATH_SEGMENT})*$")
CREDENTIAL_NAMESPACE = "credential"
PROFILE_NAMESPACE = "profile"
WORKFLOW_NAMESPACE = "workflow"
CREDENTIAL_KEYS = frozenset({"username", "password"})
WORKFLOW_KEYS = frozenset({"name", "start_url"})
PASSWORD_TEMPLATE = f"{CREDENTIAL_NAMESPACE}.password"

SELECT_MATCH_VALUES = frozenset({"label", "value"})
WAIT_STATES = frozenset({"visible", "hidden", "attached", "detached"})

_CRON_FIELD_RANGES = ((0, 59), (0, 23), (1, 31), (1, 12), (0, 7))
_CRON_PART = re.compile(r"^(\*|\d+(-\d+)?)(/\d+)?$")


def template_keys(text: str) -> list[str]:
    """Return the `{{...}}` keys in `text`, raising ValueError if the syntax or a key is invalid.

    Only the shape is checked. Nothing is resolved here, so no secret is ever read.
    """
    keys: list[str] = []
    for match in TEMPLATE_PATTERN.finditer(text):
        key = match.group(1).strip()
        _check_template_key(key)
        keys.append(key)
    if "{{" in TEMPLATE_PATTERN.sub("", text) or "}}" in TEMPLATE_PATTERN.sub("", text):
        raise ValueError("unbalanced {{ }} in template")
    return keys


def _check_template_key(key: str) -> None:
    if not _TEMPLATE_PATH.match(key):
        raise ValueError(f"invalid template key '{key}'")
    namespace, _, rest = key.partition(".")
    if namespace == PROFILE_NAMESPACE and rest:
        return
    if namespace == CREDENTIAL_NAMESPACE and rest in CREDENTIAL_KEYS:
        return
    if namespace == WORKFLOW_NAMESPACE and rest in WORKFLOW_KEYS:
        return
    raise ValueError(
        f"unknown template key '{key}'; use profile.<field>, credential.username, "
        "credential.password, workflow.start_url or workflow.name"
    )


def _validate_cron_field(part: str, low: int, high: int) -> bool:
    for item in part.split(","):
        if not _CRON_PART.match(item):
            return False
        base, _, step = item.partition("/")
        if step and int(step) < 1:
            return False
        if base == "*":
            continue
        bounds = [int(number) for number in base.split("-")]
        if any(not low <= number <= high for number in bounds) or bounds != sorted(bounds):
            return False
    return True


def validate_cron(value: str) -> str:
    fields = value.split()
    if len(fields) != len(_CRON_FIELD_RANGES) or not all(
        _validate_cron_field(part, low, high)
        for part, (low, high) in zip(fields, _CRON_FIELD_RANGES, strict=True)
    ):
        raise ValueError("schedule_cron must be a valid 5-field cron expression")
    return " ".join(fields)


def validate_start_url(value: str) -> str:
    value = value.strip()
    try:
        parts = urlsplit(value)
        host = parts.hostname
    except ValueError as exc:
        raise ValueError("start_url must be a valid URL") from exc
    if parts.scheme not in ALLOWED_URL_SCHEMES or not host:
        raise ValueError("start_url must be a valid http(s) URL with a host")
    return value


def _require_str(options: dict[str, Any], key: str) -> str:
    value = options.get(key)
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"options.{key} is required and must be a non-empty string")
    return value


def _optional_str(options: dict[str, Any], key: str) -> None:
    if key in options and (not isinstance(options[key], str) or not options[key].strip()):
        raise ValueError(f"options.{key} must be a non-empty string")


def _check_goto(options: dict[str, Any]) -> None:
    _require_str(options, "url")


def _check_select(options: dict[str, Any]) -> None:
    if "match" in options and options["match"] not in SELECT_MATCH_VALUES:
        raise ValueError("options.match must be 'label' or 'value'")


def _check_upload(options: dict[str, Any]) -> None:
    _require_str(options, "file_template")


def _check_download(options: dict[str, Any]) -> None:
    _optional_str(options, "save_as")
    save_as = options.get("save_as")
    if isinstance(save_as, str) and ("/" in save_as or "\\" in save_as or ".." in save_as):
        raise ValueError("options.save_as must be a file name, not a path")


def _check_wait_for(options: dict[str, Any]) -> None:
    if "state" in options and options["state"] not in WAIT_STATES:
        raise ValueError(f"options.state must be one of {sorted(WAIT_STATES)}")


def _check_extract_table(options: dict[str, Any]) -> None:
    _require_str(options, "output_key")
    columns = options.get("columns")
    if columns is None:
        return
    valid = isinstance(columns, list) and len(columns) <= MAX_COLUMNS
    if not valid or not all(isinstance(c, str) and c.strip() for c in columns):
        raise ValueError("options.columns must be a list of non-empty strings")


def _check_paginate(options: dict[str, Any]) -> None:
    _require_str(options, "next_selector")
    max_pages = options.get("max_pages")
    if max_pages is not None and (
        isinstance(max_pages, bool)
        or not isinstance(max_pages, int)
        or not 1 <= max_pages <= MAX_PAGES_LIMIT
    ):
        raise ValueError(f"options.max_pages must be an integer from 1 to {MAX_PAGES_LIMIT}")
    repeat = options.get("repeat_steps")
    if repeat is not None and (
        not isinstance(repeat, list)
        or not all(isinstance(n, int) and not isinstance(n, bool) and n >= 1 for n in repeat)
    ):
        raise ValueError("options.repeat_steps must be a list of step orders (integers >= 1)")


def _check_assert_text(options: dict[str, Any]) -> None:
    _require_str(options, "expected")


# Allowed option keys and extra checks per action. Unlisted actions take no options.
_OPTION_RULES: dict[StepAction, tuple[frozenset[str], Any]] = {
    StepAction.GOTO: (frozenset({"url"}), _check_goto),
    StepAction.SELECT: (frozenset({"match"}), _check_select),
    StepAction.UPLOAD: (frozenset({"file_template"}), _check_upload),
    StepAction.DOWNLOAD: (frozenset({"save_as"}), _check_download),
    StepAction.WAIT_FOR: (frozenset({"state"}), _check_wait_for),
    StepAction.EXTRACT_TABLE: (frozenset({"columns", "output_key"}), _check_extract_table),
    StepAction.PAGINATE: (
        frozenset({"next_selector", "max_pages", "repeat_steps"}),
        _check_paginate,
    ),
    StepAction.ASSERT_TEXT: (frozenset({"expected"}), _check_assert_text),
}
VALUE_ACTIONS = frozenset({StepAction.FILL, StepAction.SELECT})


class StepInput(BaseModel):
    id: uuid.UUID | None = None
    order: int = Field(ge=1)
    action: StepAction
    selector: str | None = Field(default=None, max_length=MAX_TEXT_LENGTH)
    fallback_selectors: list[str] = Field(default_factory=list, max_length=MAX_FALLBACKS)
    value_template: str | None = Field(default=None, max_length=MAX_TEXT_LENGTH)
    intent: str = Field(min_length=1, max_length=MAX_TEXT_LENGTH)
    frame_selector: str | None = Field(default=None, max_length=MAX_TEXT_LENGTH)
    timeout_ms: int = Field(default=DEFAULT_TIMEOUT_MS, ge=1, le=MAX_TIMEOUT_MS)
    requires_approval: bool = False
    options: dict[str, Any] = Field(default_factory=dict)

    @model_validator(mode="after")
    def _check_step(self) -> Self:
        if self.action not in SELECTORLESS_ACTIONS and not (self.selector or "").strip():
            raise ValueError(f"selector is required for action '{self.action.value}'")
        if self.action in VALUE_ACTIONS and not (self.value_template or "").strip():
            raise ValueError(f"value_template is required for action '{self.action.value}'")
        self._check_options()
        self._check_templates()
        return self

    def _check_options(self) -> None:
        allowed, check = _OPTION_RULES.get(self.action, (frozenset(), None))
        unknown = sorted(set(self.options) - allowed)
        if unknown:
            raise ValueError(f"options has unknown keys for '{self.action.value}': {unknown}")
        if check is not None:
            check(self.options)

    def _check_templates(self) -> None:
        if self.value_template:
            template_keys(self.value_template)
        for key, value in self.options.items():
            if not isinstance(value, str):
                continue
            keys = template_keys(value)
            if PASSWORD_TEMPLATE in keys:
                raise ValueError(f"options.{key} can't use {{{{{PASSWORD_TEMPLATE}}}}}")

    @field_validator("fallback_selectors")
    @classmethod
    def _check_fallbacks(cls, value: list[str]) -> list[str]:
        if any(not item.strip() or len(item) > MAX_TEXT_LENGTH for item in value):
            raise ValueError("fallback_selectors must be non-empty strings")
        return value

    def uses_credential(self) -> bool:
        texts = [
            self.value_template or "",
            *(v for v in self.options.values() if isinstance(v, str)),
        ]
        return any(
            key.startswith(f"{CREDENTIAL_NAMESPACE}.")
            for text in texts
            for key in template_keys(text)
        )


def _check_step_list(steps: list[StepInput]) -> list[StepInput]:
    orders = [step.order for step in steps]
    if len(set(orders)) != len(orders):
        raise ValueError("step order values must be unique")
    ids = [step.id for step in steps if step.id is not None]
    if len(set(ids)) != len(ids):
        raise ValueError("step ids must be unique")
    return steps


class WorkflowCreate(BaseModel):
    name: str = Field(min_length=1, max_length=MAX_NAME_LENGTH)
    description: str | None = Field(default=None, max_length=MAX_TEXT_LENGTH)
    start_url: str = Field(min_length=1, max_length=MAX_URL_LENGTH)
    credential_id: uuid.UUID | None = None
    profile_id: uuid.UUID | None = None
    schedule_cron: str | None = None
    headed: bool = False
    steps: list[StepInput] = Field(default_factory=list, max_length=MAX_STEPS)

    _check_url = field_validator("start_url")(validate_start_url)
    _check_steps = field_validator("steps")(_check_step_list)

    @field_validator("schedule_cron")
    @classmethod
    def _check_cron(cls, value: str | None) -> str | None:
        return None if value is None else validate_cron(value)


class WorkflowUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=MAX_NAME_LENGTH)
    description: str | None = Field(default=None, max_length=MAX_TEXT_LENGTH)
    start_url: str | None = Field(default=None, min_length=1, max_length=MAX_URL_LENGTH)
    credential_id: uuid.UUID | None = None
    profile_id: uuid.UUID | None = None
    schedule_cron: str | None = None
    is_active: bool | None = None
    headed: bool | None = None

    @model_validator(mode="after")
    def _no_explicit_nulls(self) -> Self:
        # description, credential_id, profile_id and schedule_cron may be cleared with null.
        for field in ("name", "start_url", "is_active", "headed"):
            if field in self.model_fields_set and getattr(self, field) is None:
                raise ValueError(f"{field} can't be null")
        return self

    @field_validator("start_url")
    @classmethod
    def _check_url(cls, value: str | None) -> str | None:
        return None if value is None else validate_start_url(value)

    @field_validator("schedule_cron")
    @classmethod
    def _check_cron(cls, value: str | None) -> str | None:
        return None if value is None else validate_cron(value)


class StepsReplace(BaseModel):
    steps: list[StepInput] = Field(max_length=MAX_STEPS)

    _check_steps = field_validator("steps")(_check_step_list)


class WorkflowDuplicate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=MAX_NAME_LENGTH)


class WorkflowRunRequest(BaseModel):
    profile_id: uuid.UUID | None = None
    headed: bool | None = None


class WorkflowRunResponse(BaseModel):
    run_id: uuid.UUID
    status: RunStatus


class StepRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    order: int
    action: StepAction
    selector: str | None
    fallback_selectors: list[str]
    value_template: str | None
    intent: str
    frame_selector: str | None
    timeout_ms: int
    requires_approval: bool
    options: dict[str, Any]
    last_healed_at: datetime | None
    consecutive_failures: int


class StepsRead(BaseModel):
    steps: list[StepRead]


class LastRun(BaseModel):
    id: uuid.UUID
    status: RunStatus
    started_at: datetime | None


class WorkflowRead(BaseModel):
    id: uuid.UUID
    name: str
    description: str | None
    start_url: str
    credential_id: uuid.UUID | None
    profile_id: uuid.UUID | None
    schedule_cron: str | None
    is_active: bool
    breaker_tripped: bool
    headed: bool
    modal_handlers: list[dict[str, Any]]
    last_run: LastRun | None
    step_count: int
    created_at: datetime
    updated_at: datetime


class WorkflowDetail(WorkflowRead):
    steps: list[StepRead]
