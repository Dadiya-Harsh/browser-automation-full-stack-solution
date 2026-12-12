"""The one place `{{...}}` templates are resolved, and the only place a password is decrypted.

Resolution happens right before an action runs. Credential values are only allowed in a `fill`
step's `value_template`; anywhere else the step fails. Secrets are returned in
`ResolvedStep.secrets` so callers can mask them in errors, logs and DOM snapshots.
"""

from collections.abc import Mapping
from pathlib import Path
from typing import Any

from app.config import Settings
from app.engine.step_types import MASK, ResolvedStep, StepFailure
from app.models import Credential, Profile, Workflow, WorkflowStep
from app.models.enums import StepAction
from app.schemas.workflows import (
    CREDENTIAL_NAMESPACE,
    PROFILE_NAMESPACE,
    TEMPLATE_PATTERN,
    WORKFLOW_NAMESPACE,
)
from app.services import crypto

FILES_SEGMENT = "files"
PREVIEW_MAX_LENGTH = 100
_TRUE_TEXT = "true"
_FALSE_TEXT = "false"


def mask_secrets(text: str, secrets: frozenset[str] | set[str]) -> str:
    """Replace every known secret value, longest first so a prefix can't leave a tail behind."""
    for secret in sorted(secrets, key=len, reverse=True):
        if secret:
            text = text.replace(secret, MASK)
    return text


def references_credential(step: WorkflowStep) -> bool:
    """True when the step's value or a string option uses a `{{credential.*}}` template."""
    texts = [
        step.value_template or "",
        *(v for v in (step.options or {}).values() if isinstance(v, str)),
    ]
    return any(
        match.group(1).strip().partition(".")[0] == CREDENTIAL_NAMESPACE
        for text in texts
        for match in TEMPLATE_PATTERN.finditer(text)
    )


def _render_value(value: Any) -> str:
    if isinstance(value, bool):
        return _TRUE_TEXT if value else _FALSE_TEXT
    if isinstance(value, list):
        return ", ".join(_render_value(item) for item in value)
    return str(value)


def _walk(data: Mapping[str, Any], path: list[str]) -> Any:
    current: Any = data
    for part in path:
        if not isinstance(current, Mapping) or part not in current:
            raise KeyError(part)
        current = current[part]
    if current is None or isinstance(current, Mapping):
        raise KeyError(path[-1])
    return current


class _Resolver:
    def __init__(
        self,
        workflow: Workflow,
        credential: Credential | None,
        profile: Profile | None,
        profile_files: Mapping[str, Path],
        settings: Settings,
    ) -> None:
        self.workflow = workflow
        self.credential = credential
        self.profile = profile
        self.profile_files = profile_files
        self.settings = settings
        self.secrets: set[str] = set()
        self.uses_password = False
        self.uses_username = False

    def lookup(self, key: str, *, allow_credential: bool) -> str:
        namespace, _, rest = key.partition(".")
        if namespace == CREDENTIAL_NAMESPACE:
            if not allow_credential:
                raise StepFailure(
                    "credential values can only be used in the value of a fill step", fatal=True
                )
            return self._credential(rest)
        if namespace == PROFILE_NAMESPACE:
            return self._profile(rest)
        if namespace == WORKFLOW_NAMESPACE:
            return self._workflow(rest)
        raise StepFailure(f"unknown template key '{key}'", fatal=True)

    def _workflow(self, field: str) -> str:
        return self.workflow.start_url if field == "start_url" else self.workflow.name

    def _profile(self, path: str) -> str:
        if self.profile is None:
            raise StepFailure(
                f"template '{{{{profile.{path}}}}}' needs a profile, but none is linked", fatal=True
            )
        parts = path.split(".")
        if parts[0] == FILES_SEGMENT and len(parts) == 2:
            stored = self.profile_files.get(parts[1])
            if stored is None:
                raise StepFailure(f"profile file '{parts[1]}' is not available", fatal=True)
            return str(stored)
        try:
            return _render_value(_walk(self.profile.data, parts))
        except KeyError as exc:
            raise StepFailure(f"profile field '{path}' is missing", fatal=True) from exc

    def _credential(self, field: str) -> str:
        if self.credential is None:
            raise StepFailure(
                "a credential template needs a credential on the workflow", fatal=True
            )
        if field == "username":
            self.uses_username = True
            value = self.credential.username
        else:
            self.uses_password = True
            value = self._decrypt()
        self.secrets.add(value)
        return value

    def _decrypt(self) -> str:
        assert self.credential is not None
        try:
            return crypto.decrypt(self.credential.password_encrypted, self.settings)
        except crypto.CryptoError as exc:
            raise StepFailure(
                f"could not decrypt the credential password: {exc}", fatal=True
            ) from exc

    def render(self, text: str, *, allow_credential: bool) -> str:
        return TEMPLATE_PATTERN.sub(
            lambda match: self.lookup(match.group(1).strip(), allow_credential=allow_credential),
            text,
        )


def _preview(step: WorkflowStep, resolver: _Resolver, value: str | None) -> str | None:
    if resolver.uses_password or resolver.uses_username:
        return MASK
    if not value or step.action in (StepAction.UPLOAD, StepAction.GOTO):
        return None
    return value[:PREVIEW_MAX_LENGTH]


def resolve_step(
    step: WorkflowStep,
    *,
    workflow: Workflow,
    credential: Credential | None,
    profile: Profile | None,
    profile_files: Mapping[str, Path],
    settings: Settings,
) -> ResolvedStep:
    """Resolve the step's `value_template` and string options. Raises `StepFailure` (fatal)."""
    resolver = _Resolver(workflow, credential, profile, profile_files, settings)
    allow_credential = step.action == StepAction.FILL
    value = (
        resolver.render(step.value_template, allow_credential=allow_credential)
        if step.value_template
        else None
    )
    options = {
        key: resolver.render(item, allow_credential=False) if isinstance(item, str) else item
        for key, item in (step.options or {}).items()
    }
    return ResolvedStep(
        value=value,
        options=options,
        secrets=frozenset(resolver.secrets),
        uses_password=resolver.uses_password,
        uses_username=resolver.uses_username,
        preview=_preview(step, resolver, value),
    )
