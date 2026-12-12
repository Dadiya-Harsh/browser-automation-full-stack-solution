import uuid
from collections.abc import AsyncIterator

import httpx
import pytest
from fastapi import FastAPI
from pydantic import SecretStr
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_app_settings, get_db
from app.config import Settings, get_settings
from app.core.errors import AppError
from app.main import create_app
from app.models import HealEvent, Run, RunStep, User, Workflow, WorkflowStep
from app.models.enums import HealSource, RunStatus, StepAction, StepStatus
from app.schemas.runs import MAX_SELECTOR_LENGTH
from app.services import auth as auth_service
from app.services import live_ticket, takeover

RUNS = "/api/runs"
VNC_AUTH = "/api/internal/vnc-auth"
LOGIN = "/api/auth/login"
EMAIL = "takeover@autofill.local"
PASSWORD = "demo1234"
OLD_SELECTOR = "#submit"
NEW_SELECTOR = "#save-btn"


@pytest.fixture
def settings() -> Settings:
    return get_settings().model_copy(update={"jwt_secret": SecretStr("t" * 40)})


@pytest.fixture
async def app(session: AsyncSession, settings: Settings) -> FastAPI:
    application = create_app()

    async def _db() -> AsyncIterator[AsyncSession]:
        yield session

    application.dependency_overrides[get_db] = _db
    application.dependency_overrides[get_app_settings] = lambda: settings
    return application


@pytest.fixture
async def anon_client(app: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as http_client:
        yield http_client


@pytest.fixture
async def client(anon_client: httpx.AsyncClient, session: AsyncSession) -> httpx.AsyncClient:
    session.add(User(email=EMAIL, password_hash=auth_service.hash_password(PASSWORD)))
    await session.flush()
    response = await anon_client.post(LOGIN, json={"email": EMAIL, "password": PASSWORD})
    assert response.status_code == 200
    return anon_client


async def _paused_run(
    session: AsyncSession,
    *,
    headed: bool = False,
    run_headed: bool | None = None,
    status: RunStatus = RunStatus.PAUSED,
) -> tuple[Run, RunStep, WorkflowStep]:
    workflow = Workflow(name="Add candidate", start_url="http://portal.test", headed=headed)
    session.add(workflow)
    await session.flush()
    step = WorkflowStep(
        workflow_id=workflow.id,
        order=1,
        action=StepAction.CLICK,
        selector=OLD_SELECTOR,
        fallback_selectors=["#other"],
        intent="Submit",
    )
    run = Run(
        workflow_id=workflow.id,
        workflow_name=workflow.name,
        status=status,
        headed=run_headed,
        pause_reason="Step 1 needs a human" if status == RunStatus.PAUSED else None,
    )
    session.add_all([step, run])
    await session.flush()
    stuck = RunStep(
        run_id=run.id,
        step_id=step.id,
        step_order=1,
        action=StepAction.CLICK,
        intent="Submit",
        status=StepStatus.FAILED,
        error="heal_budget_exhausted",
        attempts=[],
    )
    session.add(stuck)
    await session.flush()
    return run, stuck, step


async def test_takeover_requires_a_paused_run(
    client: httpx.AsyncClient, session: AsyncSession
) -> None:
    run, _, _ = await _paused_run(session, status=RunStatus.RUNNING)

    response = await client.post(f"{RUNS}/{run.id}/takeover")

    assert response.status_code == 409


async def test_takeover_marks_the_paused_run_as_controlled(
    client: httpx.AsyncClient, session: AsyncSession
) -> None:
    run, _, _ = await _paused_run(session)

    response = await client.post(f"{RUNS}/{run.id}/takeover")

    assert response.status_code == 200
    assert (response.json()["status"], response.json()["takeover_active"]) == ("paused", True)


async def test_resume_requires_a_paused_run(
    client: httpx.AsyncClient, session: AsyncSession
) -> None:
    run, _, _ = await _paused_run(session, status=RunStatus.SUCCESS)

    response = await client.post(f"{RUNS}/{run.id}/resume", json={"mark_step_done": True})

    assert response.status_code == 409


async def test_resume_with_step_done_rewrites_the_stuck_step_as_done(
    client: httpx.AsyncClient, session: AsyncSession
) -> None:
    run, stuck, _ = await _paused_run(session)
    await client.post(f"{RUNS}/{run.id}/takeover")

    response = await client.post(f"{RUNS}/{run.id}/resume", json={"mark_step_done": True})

    body = response.json()
    assert (body["status"], body["takeover_active"], body["pause_reason"]) == (
        "running",
        False,
        None,
    )
    await session.refresh(stuck)
    assert (stuck.status, stuck.error) == (StepStatus.PASSED, None)
    assert [a["kind"] for a in stuck.attempts] == ["manual"]


async def test_resume_without_step_done_leaves_the_step_to_be_retried(
    client: httpx.AsyncClient, session: AsyncSession
) -> None:
    run, stuck, _ = await _paused_run(session)

    response = await client.post(f"{RUNS}/{run.id}/resume", json={"mark_step_done": False})

    assert response.json()["status"] == "running"
    await session.refresh(stuck)
    assert stuck.status == StepStatus.FAILED


async def test_resume_with_new_selector_saves_a_manual_heal(
    client: httpx.AsyncClient, session: AsyncSession
) -> None:
    run, stuck, step = await _paused_run(session)

    response = await client.post(
        f"{RUNS}/{run.id}/resume", json={"mark_step_done": False, "new_selector": NEW_SELECTOR}
    )

    assert response.status_code == 200
    await session.refresh(step)
    assert (step.selector, step.fallback_selectors) == (NEW_SELECTOR, [OLD_SELECTOR, "#other"])
    event = (await session.scalars(select(HealEvent).where(HealEvent.run_id == run.id))).one()
    assert (event.source, event.old_selector, event.new_selector) == (
        HealSource.MANUAL,
        OLD_SELECTOR,
        NEW_SELECTOR,
    )
    await session.refresh(stuck)
    assert stuck.status == StepStatus.FAILED


async def test_resume_with_step_done_and_selector_links_the_heal(
    client: httpx.AsyncClient, session: AsyncSession
) -> None:
    run, stuck, _ = await _paused_run(session)

    await client.post(
        f"{RUNS}/{run.id}/resume", json={"mark_step_done": True, "new_selector": NEW_SELECTOR}
    )

    await session.refresh(stuck)
    event = (await session.scalars(select(HealEvent).where(HealEvent.run_id == run.id))).one()
    assert (stuck.status, stuck.heal_id) == (StepStatus.HEALED, event.id)


async def test_resume_rejects_an_empty_selector(
    client: httpx.AsyncClient, session: AsyncSession
) -> None:
    run, _, _ = await _paused_run(session)

    response = await client.post(
        f"{RUNS}/{run.id}/resume", json={"mark_step_done": True, "new_selector": ""}
    )

    assert response.status_code == 422


@pytest.mark.parametrize(
    "selector",
    ["   ", "#a\n#b", "a\x00b"],
)
async def test_resume_rejects_a_selector_that_cannot_be_valid_and_changes_nothing(
    client: httpx.AsyncClient, session: AsyncSession, selector: str
) -> None:
    run, _, step = await _paused_run(session)

    response = await client.post(
        f"{RUNS}/{run.id}/resume", json={"mark_step_done": False, "new_selector": selector}
    )

    assert response.status_code == 422
    assert response.json()["error"]["details"] == {"field": "new_selector"}
    await session.refresh(run)
    await session.refresh(step)
    assert (run.status, step.selector) == (RunStatus.PAUSED, OLD_SELECTOR)


def test_validate_selector_rejects_one_over_the_length_limit() -> None:
    with pytest.raises(AppError) as raised:
        takeover.validate_selector("x" * (MAX_SELECTOR_LENGTH + 1))

    assert raised.value.status == 422
    assert raised.value.details == {"field": "new_selector"}


async def test_resume_rejects_a_selector_over_the_length_limit(
    client: httpx.AsyncClient, session: AsyncSession
) -> None:
    run, _, _ = await _paused_run(session)

    response = await client.post(
        f"{RUNS}/{run.id}/resume", json={"mark_step_done": False, "new_selector": "x" * 2001}
    )

    assert response.status_code == 422


@pytest.mark.parametrize(
    "selector",
    [
        "button[data-testid='go']",
        'xpath=//a[@href="x]"]',
        'role=button[name="Save (all)"]',
        "text=Don't have an account?",
        "text=Price (USD",
        "text=:)",
        "text=Next [",
    ],
)
async def test_resume_accepts_well_formed_selectors(
    client: httpx.AsyncClient, session: AsyncSession, selector: str
) -> None:
    run, _, step = await _paused_run(session)

    response = await client.post(
        f"{RUNS}/{run.id}/resume", json={"mark_step_done": False, "new_selector": selector}
    )

    assert response.status_code == 200
    await session.refresh(step)
    assert step.selector == selector


async def test_live_ticket_is_view_only_until_takeover(
    client: httpx.AsyncClient, session: AsyncSession
) -> None:
    run, _, _ = await _paused_run(session)

    before = (await client.get(f"{RUNS}/{run.id}/live")).json()
    await client.post(f"{RUNS}/{run.id}/takeover")
    after = (await client.get(f"{RUNS}/{run.id}/live")).json()

    assert before["view_only"] is True
    assert after["view_only"] is False
    assert after["ws_url"].startswith("/vnc/websockify?ticket=lv_")


async def test_live_needs_a_headed_or_paused_run(
    client: httpx.AsyncClient, session: AsyncSession
) -> None:
    headless, _, _ = await _paused_run(session, status=RunStatus.RUNNING)
    headed, _, _ = await _paused_run(session, headed=True, status=RunStatus.RUNNING)
    finished, _, _ = await _paused_run(session, headed=True, status=RunStatus.SUCCESS)

    assert (await client.get(f"{RUNS}/{headless.id}/live")).status_code == 409
    assert (await client.get(f"{RUNS}/{headed.id}/live")).status_code == 200
    assert (await client.get(f"{RUNS}/{finished.id}/live")).status_code == 409


async def test_live_allows_a_run_asked_to_be_headed_on_a_headless_workflow(
    client: httpx.AsyncClient, session: AsyncSession
) -> None:
    asked, _, _ = await _paused_run(session, run_headed=True, status=RunStatus.RUNNING)
    declined, _, _ = await _paused_run(session, run_headed=False, status=RunStatus.RUNNING)

    assert (await client.get(f"{RUNS}/{asked.id}/live")).status_code == 200
    assert (await client.get(f"{RUNS}/{declined.id}/live")).status_code == 409


async def test_live_requires_login(anon_client: httpx.AsyncClient) -> None:
    response = await anon_client.get(f"{RUNS}/{uuid.uuid4()}/live")

    assert response.status_code == 401


def _ticket(run: Run, settings: Settings, *, view_only: bool) -> str:
    return live_ticket.issue(run.id, view_only=view_only, settings=settings)[0]


async def test_vnc_auth_picks_the_view_only_upstream_without_takeover(
    anon_client: httpx.AsyncClient, session: AsyncSession, settings: Settings
) -> None:
    run, _, _ = await _paused_run(session)

    response = await anon_client.get(
        VNC_AUTH, headers={"X-Vnc-Ticket": _ticket(run, settings, view_only=False)}
    )

    assert response.status_code == 204
    assert response.headers["X-Vnc-Upstream"] == f"worker:{settings.novnc_view_port}"


async def test_vnc_auth_gives_read_write_only_during_takeover_with_a_rw_ticket(
    anon_client: httpx.AsyncClient, session: AsyncSession, settings: Settings
) -> None:
    run, _, _ = await _paused_run(session)
    run.takeover_active = True
    await session.flush()

    rw = await anon_client.get(
        VNC_AUTH, headers={"X-Vnc-Ticket": _ticket(run, settings, view_only=False)}
    )
    ro = await anon_client.get(
        VNC_AUTH, headers={"X-Vnc-Ticket": _ticket(run, settings, view_only=True)}
    )

    assert rw.headers["X-Vnc-Upstream"] == f"worker:{settings.novnc_port}"
    assert ro.headers["X-Vnc-Upstream"] == f"worker:{settings.novnc_view_port}"


@pytest.mark.parametrize("ticket", ["", "lv_garbage.sig", "not-a-ticket"])
async def test_vnc_auth_rejects_bad_tickets(anon_client: httpx.AsyncClient, ticket: str) -> None:
    response = await anon_client.get(VNC_AUTH, headers={"X-Vnc-Ticket": ticket})

    assert response.status_code == 401


async def test_vnc_auth_rejects_a_ticket_after_the_run_finished(
    anon_client: httpx.AsyncClient, session: AsyncSession, settings: Settings
) -> None:
    run, _, _ = await _paused_run(session, status=RunStatus.SUCCESS)

    response = await anon_client.get(
        VNC_AUTH, headers={"X-Vnc-Ticket": _ticket(run, settings, view_only=True)}
    )

    assert response.status_code == 403


async def test_cancel_clears_the_pause_reason(
    client: httpx.AsyncClient, session: AsyncSession
) -> None:
    run, _, _ = await _paused_run(session)

    response = await client.post(f"{RUNS}/{run.id}/cancel")

    assert response.json()["pause_reason"] is None
