import uuid
from typing import Any, cast

import pytest
from cryptography.fernet import Fernet
from pydantic import SecretStr

from app.config import Settings, get_settings
from app.engine import actions, steps
from app.engine.guards import RunGuard
from app.engine.step_types import MASK, RunState, StepContext, StepFailure
from app.engine.templates import mask_secrets, resolve_step
from app.models import Credential, Profile, Workflow, WorkflowStep
from app.models.enums import StepAction
from app.services import crypto

PASSWORD = "s3cret-Pa55word"
USERNAME = "portal-user"


@pytest.fixture
def settings() -> Settings:
    return get_settings().model_copy(
        update={"fernet_key": SecretStr(Fernet.generate_key().decode())}
    )


@pytest.fixture
def credential(settings: Settings) -> Credential:
    return Credential(
        name="Portal",
        site_url="http://mock-portal",
        username=USERNAME,
        password_encrypted=crypto.encrypt(PASSWORD, settings),
    )


@pytest.fixture
def profile(tmp_path: Any) -> Profile:
    return Profile(
        name="P",
        data={
            "full_name": "Rahul Shah",
            "skills": ["Python", "SQL"],
            "willing_to_relocate": True,
            "address": {"city": "Pune"},
        },
        files={},
    )


def _workflow() -> Workflow:
    return Workflow(name="Demo flow", start_url="http://mock-portal/login")


def _step(action: StepAction, **fields: Any) -> WorkflowStep:
    fields.setdefault("options", {})
    return WorkflowStep(order=1, action=action, intent="test", **fields)


def _resolve(
    step: WorkflowStep, settings: Settings, credential: Credential | None, profile: Profile | None
) -> Any:
    return resolve_step(
        step,
        workflow=_workflow(),
        credential=credential,
        profile=profile,
        profile_files={},
        settings=settings,
    )


def test_profile_values_render_nested_lists_and_booleans(
    settings: Settings, profile: Profile
) -> None:
    step = _step(
        StepAction.FILL,
        selector="#x",
        value_template="{{profile.full_name}}|{{profile.skills}}|{{profile.willing_to_relocate}}"
        "|{{profile.address.city}}|{{workflow.name}}",
    )

    resolved = _resolve(step, settings, None, profile)

    assert resolved.value == "Rahul Shah|Python, SQL|true|Pune|Demo flow"
    assert resolved.secrets == frozenset()


def test_password_is_resolved_masked_and_kept_out_of_repr(
    settings: Settings, credential: Credential
) -> None:
    step = _step(StepAction.FILL, selector="#p", value_template="{{credential.password}}")

    resolved = _resolve(step, settings, credential, None)

    assert resolved.value == PASSWORD
    assert resolved.preview == MASK
    assert PASSWORD in resolved.secrets
    assert PASSWORD not in repr(resolved)


def test_username_preview_is_masked_too(settings: Settings, credential: Credential) -> None:
    step = _step(StepAction.FILL, selector="#u", value_template="{{credential.username}}")

    resolved = _resolve(step, settings, credential, None)

    assert resolved.preview == MASK
    assert resolved.uses_username and not resolved.uses_password


def test_credential_outside_a_fill_value_is_refused(
    settings: Settings, credential: Credential
) -> None:
    click = _step(StepAction.CLICK, selector="#x", value_template="{{credential.password}}")
    goto = _step(StepAction.GOTO, options={"url": "http://x/?u={{credential.username}}"})

    for step in (click, goto):
        with pytest.raises(StepFailure) as raised:
            _resolve(step, settings, credential, None)
        assert raised.value.fatal
        assert PASSWORD not in str(raised.value)


def test_missing_profile_field_fails_without_leaking_values(
    settings: Settings, profile: Profile
) -> None:
    step = _step(StepAction.FILL, selector="#x", value_template="{{profile.nope}}")

    with pytest.raises(StepFailure, match="profile field 'nope' is missing"):
        _resolve(step, settings, None, profile)


def test_profile_template_without_a_profile_fails(settings: Settings) -> None:
    step = _step(StepAction.FILL, selector="#x", value_template="{{profile.full_name}}")

    with pytest.raises(StepFailure, match="needs a profile"):
        _resolve(step, settings, None, None)


def test_undecryptable_password_fails_without_leaking(
    settings: Settings, credential: Credential
) -> None:
    other_key = settings.model_copy(
        update={"fernet_key": SecretStr(Fernet.generate_key().decode())}
    )
    step = _step(StepAction.FILL, selector="#p", value_template="{{credential.password}}")

    with pytest.raises(StepFailure) as raised:
        _resolve(step, other_key, credential, None)

    assert PASSWORD not in str(raised.value)
    assert credential.password_encrypted not in str(raised.value)


def test_mask_secrets_replaces_every_occurrence_longest_first() -> None:
    text = f"fill('{PASSWORD}') then {PASSWORD[:6]} again"

    masked = mask_secrets(text, {PASSWORD, PASSWORD[:6]})

    assert PASSWORD not in masked and PASSWORD[:6] not in masked
    assert masked.count(MASK) == 2


def test_failure_text_is_masked_before_it_is_stored() -> None:
    failure = StepFailure(f"typed {PASSWORD} into the field")

    error, detail = steps._describe(failure, {PASSWORD})

    assert PASSWORD not in error
    assert detail is None


def test_every_step_action_has_one_registered_function() -> None:
    assert set(actions.ACTIONS) == set(StepAction)
    for action, function in actions.ACTIONS.items():
        assert function.__name__ == f"run_{action.value}"


def _context(step: WorkflowStep, settings: Settings, **options: Any) -> StepContext:
    state = RunState(guard=RunGuard.from_settings(settings))
    ctx = StepContext(
        uuid.uuid4(), _workflow(), step, cast(Any, None), settings=settings, state=state
    )
    ctx.resolved = _resolve(step, settings, None, None)
    ctx.resolved.options.update(options)
    return ctx


async def test_actions_reuse_the_schema_option_rules(settings: Settings) -> None:
    select = _step(StepAction.SELECT, selector="#s", value_template="x")
    wait = _step(StepAction.WAIT_FOR, selector="#s")

    with pytest.raises(StepFailure, match="match"):
        await actions.run_select(_context(select, settings, match="bogus"))
    with pytest.raises(StepFailure, match="wait state"):
        await actions.run_wait_for(_context(wait, settings, state="bogus"))
