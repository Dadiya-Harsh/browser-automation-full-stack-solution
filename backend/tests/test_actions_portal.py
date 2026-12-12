"""Engine tests against the real mock portal container (`PORTAL_URL`, default http://mock-portal)."""

import asyncio
import dataclasses
import json
import logging
import uuid
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncEngine, async_sessionmaker

from app.config import Settings
from app.db import create_engine
from app.engine.browser import BrowserPool, session_path
from app.engine.step_types import MASK, Failure, PerformAttempt, StepContext, StepResult
from app.engine.steps import execute_step
from app.models import Credential, HealEvent, RunDownload, RunStep, WorkflowStep
from app.models.enums import HealKind, HealSource, RunStatus, StepAction, StepStatus
from app.schemas.credentials import CredentialUpdate
from app.schemas.workflows import StepInput
from app.services import credentials as credentials_service
from app.services import llm
from app.services.seed_demo import START_URL, seed_demo_workflow
from tests import portal_helpers as ph
from tests.portal_helpers import Factory

pytestmark = pytest.mark.browser

# Everything that could hold the decrypted password must never contain it.
SENSITIVE_COLUMNS = (
    "attempts",
    "value_preview",
    "error",
    "error_detail",
    "used_selector",
    "page_url",
)


@pytest.fixture(autouse=True)
def no_ai_calls(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    calls: list[str] = []

    async def forbidden(*args: object, **kwargs: object) -> None:
        calls.append("complete_json")
        raise AssertionError("an AI call was made during a deterministic run")

    monkeypatch.setattr(llm, "complete_json", forbidden)
    return calls


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return ph.portal_settings(tmp_path)


@pytest.fixture
async def factory(
    committed_database_settings: Settings, settings: Settings
) -> AsyncIterator[Factory]:
    ph.require_portal()
    engine: AsyncEngine = create_engine(committed_database_settings)
    try:
        assert await seed_demo_workflow(engine, settings)
        yield async_sessionmaker(engine, expire_on_commit=False)
    finally:
        await engine.dispose()


@pytest.fixture
async def pool() -> AsyncIterator[BrowserPool]:
    async with BrowserPool() as browser_pool:
        yield browser_pool


def _assert_no_password(rows: list[RunStep]) -> None:
    for row in rows:
        for column in SENSITIVE_COLUMNS:
            assert ph.PORTAL_PASSWORD not in str(getattr(row, column))


async def test_seed_is_idempotent(factory: Factory, settings: Settings) -> None:
    engine = factory.kw["bind"]

    assert await seed_demo_workflow(engine, settings) is False
    async with factory() as session:
        assert len((await session.scalars(select(Credential))).all()) == 1


async def test_seed_is_skipped_without_a_fernet_key(
    factory: Factory, settings: Settings, caplog: pytest.LogCaptureFixture
) -> None:
    blank = settings.model_copy(update={"fernet_key": type(settings.fernet_key)("")})
    async with factory() as session:
        await session.execute(update(Credential).values(name="renamed"))
        await session.commit()

    with caplog.at_level(logging.WARNING):
        assert await seed_demo_workflow(factory.kw["bind"], blank) is False
    assert "FERNET_KEY" in caplog.text


async def test_seeded_workflow_passes_on_v1_with_zero_ai_calls(
    factory: Factory,
    pool: BrowserPool,
    settings: Settings,
    no_ai_calls: list[str],
    caplog: pytest.LogCaptureFixture,
) -> None:
    workflow = await ph.seeded_workflow(factory)

    with caplog.at_level(logging.DEBUG):
        outcome, run = await ph.run_workflow(factory, pool, settings, workflow)

    assert outcome.status == RunStatus.SUCCESS, outcome.error
    rows = await ph.run_steps_of(factory, run)
    expected_steps = await _step_count(factory, workflow)
    assert len(rows) == expected_steps
    assert [row.status for row in rows] == [StepStatus.PASSED] * expected_steps
    assert all(
        [a["kind"] for a in row.attempts] == ["selector"] and a["result"] == "passed"
        for row in rows
        for a in row.attempts
    )
    assert no_ai_calls == []
    # The success check passed on its element, not on the page-text fallback.
    assert rows[-1].action == StepAction.ASSERT_TEXT
    assert rows[-1].error_detail is None
    assert "passed on page text" not in (rows[-1].value_preview or "")
    assert rows[3].value_preview == MASK and rows[2].value_preview == MASK
    assert ph.PORTAL_PASSWORD not in caplog.text
    _assert_no_password(rows)


async def _step_count(factory: Factory, workflow: Any) -> int:
    async with factory() as session:
        steps = await session.scalars(
            select(WorkflowStep).where(WorkflowStep.workflow_id == workflow.id)
        )
        return len(steps.all())


async def test_forced_failure_saves_evidence_and_stops_the_run(
    factory: Factory, pool: BrowserPool, settings: Settings
) -> None:
    workflow = await ph.seeded_workflow(factory)
    await ph.set_start_url(factory, workflow, f"{START_URL}&version=v2&newsletter=0")
    await ph.set_timeouts(factory, workflow, 3000)

    outcome, run = await ph.run_workflow(factory, pool, settings, workflow)

    assert outcome.status == RunStatus.FAILED
    assert outcome.error is not None and "Timeout" in outcome.error
    rows = await ph.run_steps_of(factory, run)
    failed = rows[-1]
    assert len(rows) == 8 and failed.status == StepStatus.FAILED
    assert [(a["kind"], a["result"]) for a in failed.attempts] == [
        ("selector", "not_found"),
        ("fallback", "not_found"),
        ("modal_dismiss", "no_modal"),
    ]
    assert ph.file_size(failed.screenshot_path) > 0
    dom = ph.read_text(failed.dom_path)
    assert "candidate-name" in dom and ph.PORTAL_PASSWORD not in dom
    assert failed.screenshot_path is not None and str(run.id) in failed.screenshot_path
    _assert_no_password(rows)


async def test_fallback_selector_rescues_a_broken_main_selector(
    factory: Factory, pool: BrowserPool, settings: Settings
) -> None:
    workflow = await ph.seeded_workflow(factory)
    async with factory() as session, session.begin():
        await session.execute(
            update(WorkflowStep)
            .where(WorkflowStep.workflow_id == workflow.id, WorkflowStep.order == 8)
            .values(selector="#does-not-exist", timeout_ms=ph.FAST_TIMEOUT_MS)
        )

    outcome, run = await ph.run_workflow(factory, pool, settings, workflow)

    assert outcome.status == RunStatus.SUCCESS, outcome.error
    step = (await ph.run_steps_of(factory, run))[7]
    assert step.used_selector == "input[name=full-name]"
    assert [(a["kind"], a["result"]) for a in step.attempts] == [
        ("selector", "not_found"),
        ("fallback", "passed"),
    ]


async def test_modal_is_dismissed_and_the_step_retried(
    factory: Factory, pool: BrowserPool, settings: Settings
) -> None:
    workflow = await ph.seeded_workflow(factory)
    await ph.set_start_url(factory, workflow, "http://mock-portal/login?modal=1")
    await ph.set_timeouts(factory, workflow, 2500)
    # Without the explicit popup step the overlay blocks the login click.
    async with factory() as session, session.begin():
        await session.execute(
            delete(WorkflowStep).where(
                WorkflowStep.workflow_id == workflow.id, WorkflowStep.order == 2
            )
        )

    outcome, run = await ph.run_workflow(factory, pool, settings, workflow)

    assert outcome.status == RunStatus.SUCCESS, outcome.error
    login_click = ph.row_for(await ph.run_steps_of(factory, run), 5)
    assert [(a["kind"], a["result"]) for a in login_click.attempts] == [
        ("selector", "blocked_by_modal"),
        ("modal_dismiss", "closed"),
        ("selector", "passed"),
    ]


async def test_explicit_dismiss_modal_step_closes_the_cookie_popup(
    factory: Factory, pool: BrowserPool, settings: Settings
) -> None:
    workflow = await ph.seeded_workflow(factory)
    await ph.set_start_url(factory, workflow, "http://mock-portal/login?modal=1")

    outcome, run = await ph.run_workflow(factory, pool, settings, workflow)

    assert outcome.status == RunStatus.SUCCESS, outcome.error
    assert (await ph.run_steps_of(factory, run))[1].attempts[0]["result"] == "passed"


async def test_two_simultaneous_runs_do_not_share_cookies(
    factory: Factory, pool: BrowserPool, settings: Settings
) -> None:
    seeded = await ph.seeded_workflow(factory)
    protected = [
        StepInput(
            order=2,
            action=StepAction.GOTO,
            intent="Open a page that needs a login",
            options={"url": "http://mock-portal/candidates/new?modal=0"},
        ),
        StepInput(
            order=3,
            action=StepAction.WAIT_FOR,
            intent="Form is visible",
            selector="#full-name",
            timeout_ms=ph.FAST_TIMEOUT_MS,
        ),
    ]
    # B never logs in, so it only passes if it can see A's session cookie.
    anonymous = await ph.add_login_workflow(factory, protected, login_steps=1)
    a_logged_in = asyncio.Event()
    b_finished = asyncio.Event()

    async def run_a(ctx: StepContext) -> StepResult:
        if ctx.step.order == 7:
            a_logged_in.set()
            await b_finished.wait()
        return await execute_step(ctx)

    async def run_b(ctx: StepContext) -> StepResult:
        if ctx.step.order == 1:
            await a_logged_in.wait()
        result = await execute_step(ctx)
        if result.status == StepStatus.FAILED:
            b_finished.set()
        return result

    (outcome_a, _), (outcome_b, _) = await asyncio.gather(
        ph.run_workflow(factory, pool, settings, seeded, run_a),
        ph.run_workflow(factory, pool, settings, anonymous, run_b),
    )

    assert outcome_a.status == RunStatus.SUCCESS, outcome_a.error
    assert outcome_b.status == RunStatus.FAILED


async def test_credential_is_refused_on_a_different_host(
    factory: Factory, pool: BrowserPool, settings: Settings
) -> None:
    workflow = await ph.seeded_workflow(factory)
    async with factory() as session, session.begin():
        await session.execute(update(Credential).values(site_url="http://other.example"))
    await ph.set_timeouts(factory, workflow)

    outcome, run = await ph.run_workflow(factory, pool, settings, workflow)

    assert outcome.status == RunStatus.FAILED
    rows = await ph.run_steps_of(factory, run)
    failed = rows[-1]
    assert failed.step_order == 3
    assert "page host is not the credential's site" in (failed.error or "")
    assert len(failed.attempts) == 1
    assert failed.screenshot_path is None
    assert failed.dom_path is not None
    _assert_no_password(rows)


async def test_password_is_refused_in_a_non_password_field(
    factory: Factory, pool: BrowserPool, settings: Settings
) -> None:
    workflow = await ph.seeded_workflow(factory)
    async with factory() as session, session.begin():
        await session.execute(
            update(WorkflowStep)
            .where(WorkflowStep.workflow_id == workflow.id, WorkflowStep.order == 4)
            .values(selector="#username", fallback_selectors=[])
        )
    await ph.set_timeouts(factory, workflow)

    outcome, run = await ph.run_workflow(factory, pool, settings, workflow)

    assert outcome.status == RunStatus.FAILED
    assert "non-password field" in (outcome.error or "")
    _assert_no_password(await ph.run_steps_of(factory, run))


class _Recorder:
    def __init__(self) -> None:
        self.states: list[Any] = []

    async def __call__(self, ctx: StepContext) -> StepResult:
        self.states.append(ctx.state)
        return await execute_step(ctx)


async def test_table_pagination_download_and_frame_actions(
    factory: Factory, pool: BrowserPool, settings: Settings
) -> None:
    extras = [
        StepInput(
            order=7,
            action=StepAction.GOTO,
            intent="Candidates",
            options={"url": "http://mock-portal/candidates?modal=0"},
        ),
        StepInput(
            order=8,
            action=StepAction.EXTRACT_TABLE,
            intent="Read the table",
            selector="#candidates-table",
            options={"columns": ["Name", "Email"], "output_key": "candidates"},
        ),
        StepInput(
            order=9,
            action=StepAction.PAGINATE,
            intent="Walk the pages",
            selector="#next-page",
            options={"next_selector": "#next-page", "max_pages": 3, "repeat_steps": [8]},
        ),
        StepInput(
            order=10,
            action=StepAction.DOWNLOAD,
            intent="Export CSV",
            selector="#export-csv",
            options={"save_as": "all.csv"},
        ),
        StepInput(
            order=11,
            action=StepAction.GOTO,
            intent="Referrals",
            options={"url": "http://mock-portal/referrals?modal=0"},
        ),
        StepInput(
            order=12,
            action=StepAction.SWITCH_FRAME,
            intent="Referral frame",
            selector="#referral-frame",
        ),
        StepInput(
            order=13,
            action=StepAction.FILL,
            intent="Friend email",
            selector="#referral-email",
            value_template="friend@example.com",
        ),
        StepInput(order=14, action=StepAction.CLICK, intent="Send", selector="#send-referral"),
        StepInput(
            order=15,
            action=StepAction.ASSERT_TEXT,
            intent="Confirmation",
            selector="#referral-result",
            options={"expected": "Referral sent to friend@example.com"},
        ),
    ]
    workflow = await ph.add_login_workflow(factory, extras)
    recorder = _Recorder()

    outcome, run = await ph.run_workflow(factory, pool, settings, workflow, recorder)

    assert outcome.status == RunStatus.SUCCESS, outcome.error
    assert len(recorder.states[0].outputs["candidates"]) == 23
    assert set(recorder.states[0].outputs["candidates"][0]) == {"Name", "Email"}
    async with factory() as session:
        downloads = (await session.scalars(select(RunDownload))).all()
    assert [d.filename for d in downloads] == ["all.csv"]
    assert ph.file_size(downloads[0].path) > 0
    assert str(run.id) in downloads[0].path


async def test_assert_text_mismatch_fails_without_trying_fallbacks(
    factory: Factory, pool: BrowserPool, settings: Settings
) -> None:
    extras = [
        StepInput(
            order=7,
            action=StepAction.ASSERT_TEXT,
            intent="Wrong heading",
            selector="h1",
            fallback_selectors=["h2"],
            options={"expected": "No such heading"},
            timeout_ms=ph.FAST_TIMEOUT_MS,
        ),
    ]
    workflow = await ph.add_login_workflow(factory, extras)

    outcome, run = await ph.run_workflow(factory, pool, settings, workflow)

    assert outcome.status == RunStatus.FAILED
    failed = (await ph.run_steps_of(factory, run))[-1]
    assert "not found; the page shows" in (failed.error or "")
    assert len(failed.attempts) == 1


async def test_heal_hook_result_is_used_and_marked_healed(
    factory: Factory, pool: BrowserPool, settings: Settings
) -> None:
    extras = [
        StepInput(
            order=7,
            action=StepAction.CLICK,
            intent="Add candidate link",
            selector="#gone",
            timeout_ms=ph.FAST_TIMEOUT_MS,
        ),
    ]
    workflow = await ph.add_login_workflow(factory, extras)

    class StubHealer:
        def supports(self, ctx: StepContext) -> bool:
            return True

        def supports_popup(self) -> bool:
            return False

        async def heal_modal(self, ctx: StepContext, attempts: list[dict[str, Any]]) -> bool:
            return False

        async def heal_selector(
            self, ctx: StepContext, perform: PerformAttempt, attempts: list[dict[str, Any]]
        ) -> tuple[StepResult | None, Failure | None]:
            heal_id = uuid.uuid4()
            async with factory() as session, session.begin():
                session.add(
                    HealEvent(
                        id=heal_id,
                        workflow_id=ctx.workflow.id,
                        kind=HealKind.SELECTOR,
                        source=HealSource.AI,
                        verified=True,
                    )
                )
            return await perform("#logout", heal_id)

    async def with_heal(ctx: StepContext) -> StepResult:
        return await execute_step(dataclasses.replace(ctx, healer=StubHealer()))

    outcome, run = await ph.run_workflow(factory, pool, settings, workflow, with_heal)

    assert outcome.status == RunStatus.SUCCESS, outcome.error
    step = (await ph.run_steps_of(factory, run))[-1]
    assert step.status == StepStatus.HEALED
    assert step.attempts[-1]["kind"] == "ai_heal"


LOGIN_STEPS = (3, 4, 5)


async def _session_file(factory: Factory, settings: Settings, workflow: Any) -> Path:
    return session_path(settings.artifacts_dir, workflow.credential_id)


async def _stored_session_path(factory: Factory, workflow: Any) -> str | None:
    async with factory() as session:
        credential = await session.get(Credential, workflow.credential_id)
    assert credential is not None
    return credential.storage_state_path


async def _assert_trace_clean(factory: Factory, run: Any, secrets: list[str]) -> None:
    ph.assert_trace_clean((await ph.stored_run(factory, run)).trace_path, secrets)


async def test_second_run_loads_the_session_and_skips_the_login_steps(
    factory: Factory,
    pool: BrowserPool,
    settings: Settings,
    no_ai_calls: list[str],
    caplog: pytest.LogCaptureFixture,
) -> None:
    workflow = await ph.seeded_workflow(factory)
    with caplog.at_level(logging.DEBUG):
        first, first_run = await ph.run_workflow(factory, pool, settings, workflow)
        second, second_run = await ph.run_workflow(factory, pool, settings, workflow)

    assert first.status == RunStatus.SUCCESS, first.error
    assert second.status == RunStatus.SUCCESS, second.error
    first_rows = await ph.run_steps_of(factory, first_run)
    assert {row.status for row in first_rows} == {StepStatus.PASSED}
    rows = await ph.run_steps_of(factory, second_run)
    expected = await _step_count(factory, workflow)
    assert len(rows) == expected
    for row in rows:
        if row.step_order in LOGIN_STEPS:
            assert row.status == StepStatus.SKIPPED
            assert [(a["kind"], a["result"]) for a in row.attempts] == [
                ("session_active", "skipped")
            ]
        else:
            assert row.status == StepStatus.PASSED, row.step_order
    assert no_ai_calls == []
    assert ph.PORTAL_PASSWORD not in caplog.text
    _assert_no_password(first_rows + rows)
    # The login ran only in the first run, so only there was the username typed (and masked).
    await _assert_trace_clean(factory, first_run, [ph.PORTAL_PASSWORD, "admin"])
    await _assert_trace_clean(factory, second_run, [ph.PORTAL_PASSWORD])


async def test_clear_session_deletes_the_file_and_the_next_run_logs_in_again(
    factory: Factory, pool: BrowserPool, settings: Settings
) -> None:
    workflow = await ph.seeded_workflow(factory)
    state_file = await _session_file(factory, settings, workflow)
    first, _ = await ph.run_workflow(factory, pool, settings, workflow)
    assert first.status == RunStatus.SUCCESS, first.error
    assert state_file.is_file()

    async with factory() as session:
        read = await credentials_service.update_credential(
            session, workflow.credential_id, CredentialUpdate(clear_session=True), settings
        )

    assert read.has_saved_session is False
    assert not state_file.exists()
    assert await _stored_session_path(factory, workflow) is None
    second, run = await ph.run_workflow(factory, pool, settings, workflow)
    assert second.status == RunStatus.SUCCESS, second.error
    rows = await ph.run_steps_of(factory, run)
    assert {ph.row_for(rows, order).status for order in LOGIN_STEPS} == {StepStatus.PASSED}
    assert state_file.is_file()


async def test_a_session_file_the_database_does_not_point_to_is_not_loaded(
    factory: Factory, pool: BrowserPool, settings: Settings
) -> None:
    workflow = await ph.seeded_workflow(factory)
    first, _ = await ph.run_workflow(factory, pool, settings, workflow)
    assert first.status == RunStatus.SUCCESS, first.error
    async with factory() as session, session.begin():
        await session.execute(update(Credential).values(storage_state_path=None))

    second, run = await ph.run_workflow(factory, pool, settings, workflow)

    assert second.status == RunStatus.SUCCESS, second.error
    rows = await ph.run_steps_of(factory, run)
    assert {ph.row_for(rows, order).status for order in LOGIN_STEPS} == {StepStatus.PASSED}


async def test_a_session_without_a_login_still_logs_in_when_the_form_shows(
    factory: Factory, pool: BrowserPool, settings: Settings
) -> None:
    workflow = await ph.seeded_workflow(factory)
    state_file = await _session_file(factory, settings, workflow)
    state_file.parent.mkdir(parents=True, exist_ok=True)
    state_file.write_text(
        json.dumps(
            {
                "cookies": [
                    {
                        "name": "portal_session",
                        "value": "bogus",
                        "domain": "mock-portal",
                        "path": "/",
                        "expires": -1,
                        "httpOnly": False,
                        "secure": False,
                        "sameSite": "Lax",
                    }
                ],
                "origins": [],
            }
        )
    )
    async with factory() as session, session.begin():
        await session.execute(update(Credential).values(storage_state_path=str(state_file)))

    outcome, run = await ph.run_workflow(factory, pool, settings, workflow)

    assert outcome.status == RunStatus.SUCCESS, outcome.error
    rows = await ph.run_steps_of(factory, run)
    assert {ph.row_for(rows, order).status for order in LOGIN_STEPS} == {StepStatus.PASSED}


async def test_a_failed_run_that_loaded_a_session_clears_it_and_the_next_run_logs_in(
    factory: Factory, pool: BrowserPool, settings: Settings, caplog: pytest.LogCaptureFixture
) -> None:
    workflow = await ph.seeded_workflow(factory)
    state_file = await _session_file(factory, settings, workflow)
    first, _ = await ph.run_workflow(factory, pool, settings, workflow)
    assert first.status == RunStatus.SUCCESS, first.error
    # Past the login block, so the failure looks like an expired session.
    async with factory() as session, session.begin():
        await session.execute(
            update(WorkflowStep)
            .where(WorkflowStep.workflow_id == workflow.id, WorkflowStep.order == 7)
            .values(selector="#gone", fallback_selectors=[], timeout_ms=ph.FAST_TIMEOUT_MS)
        )

    with caplog.at_level(logging.INFO):
        failed, failed_run = await ph.run_workflow(factory, pool, settings, workflow)

    assert failed.status == RunStatus.FAILED
    rows = await ph.run_steps_of(factory, failed_run)
    assert ph.row_for(rows, 3).status == StepStatus.SKIPPED
    assert not state_file.exists()
    assert await _stored_session_path(factory, workflow) is None
    assert "saved session cleared" in caplog.text
    async with factory() as session, session.begin():
        await session.execute(
            update(WorkflowStep)
            .where(WorkflowStep.workflow_id == workflow.id, WorkflowStep.order == 7)
            .values(selector='nav[aria-label="Main"] a[href="/candidates/new"]')
        )

    passed, run = await ph.run_workflow(factory, pool, settings, workflow)

    assert passed.status == RunStatus.SUCCESS, passed.error
    rows = await ph.run_steps_of(factory, run)
    assert {ph.row_for(rows, order).status for order in LOGIN_STEPS} == {StepStatus.PASSED}
    assert state_file.is_file()


async def test_trace_of_a_wrong_password_run_does_not_hold_the_password(
    factory: Factory, pool: BrowserPool, settings: Settings
) -> None:
    workflow = await ph.seeded_workflow(factory)
    wrong = "wrong-Pw-4711"
    async with factory() as session:
        await credentials_service.update_credential(
            session, workflow.credential_id, CredentialUpdate(password=wrong), settings
        )
    await ph.set_timeouts(factory, workflow, ph.FAST_TIMEOUT_MS)

    outcome, run = await ph.run_workflow(factory, pool, settings, workflow)

    assert outcome.status == RunStatus.FAILED
    await _assert_trace_clean(factory, run, [wrong])
