import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_app_settings, get_db
from app.config import Settings, get_settings
from app.main import create_app
from app.models import Run, RunDownload, RunStep, User, Workflow, WorkflowStep
from app.models.enums import RunStatus, RunTrigger, StepAction, StepStatus
from app.services import auth as auth_service

RUNS = "/api/runs"
RUN_STEPS = "/api/run-steps"
LOGIN = "/api/auth/login"
EMAIL = "runs@autofill.local"
PASSWORD = "demo1234"
PNG = b"\x89PNG\r\n\x1a\nfake"
DOM = b"<html><script>alert(1)</script></html>"
ZIP = b"PK\x03\x04trace"


@pytest.fixture
def artifacts(tmp_path: Path) -> Path:
    root = tmp_path / "artifacts"
    root.mkdir()
    return root


@pytest.fixture
async def app(session: AsyncSession, artifacts: Path) -> FastAPI:
    application = create_app()
    settings: Settings = get_settings().model_copy(update={"artifacts_dir": artifacts})

    async def _db() -> AsyncIterator[AsyncSession]:
        yield session

    application.dependency_overrides[get_db] = _db
    application.dependency_overrides[get_app_settings] = lambda: settings
    return application


@pytest.fixture
async def anon_client(app: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as http_client:
        yield http_client


@pytest.fixture
async def client(anon_client: httpx.AsyncClient, session: AsyncSession) -> httpx.AsyncClient:
    session.add(User(email=EMAIL, password_hash=auth_service.hash_password(PASSWORD)))
    await session.flush()
    response = await anon_client.post(LOGIN, json={"email": EMAIL, "password": PASSWORD})
    assert response.status_code == 200
    return anon_client


async def _workflow(session: AsyncSession, name: str = "Add candidate", steps: int = 3) -> Workflow:
    workflow = Workflow(name=name, start_url="http://portal.test")
    session.add(workflow)
    await session.flush()
    for order in range(1, steps + 1):
        session.add(
            WorkflowStep(
                workflow_id=workflow.id,
                order=order,
                action=StepAction.CLICK,
                selector="#go",
                intent=f"step {order}",
            )
        )
    await session.flush()
    return workflow


async def _run(
    session: AsyncSession,
    workflow: Workflow | None = None,
    *,
    status: RunStatus = RunStatus.SUCCESS,
    trigger: RunTrigger = RunTrigger.MANUAL,
    queued_at: datetime | None = None,
    **fields: object,
) -> Run:
    run = Run(
        workflow_id=workflow.id if workflow else None,
        workflow_name=workflow.name if workflow else "Gone workflow",
        status=status,
        trigger=trigger,
        queued_at=queued_at or datetime.now(UTC),
        **fields,
    )
    session.add(run)
    await session.flush()
    return run


async def _step(
    session: AsyncSession, run: Run, order: int, status: StepStatus = StepStatus.PASSED, **f: object
) -> RunStep:
    step = RunStep(
        run_id=run.id,
        step_order=order,
        action=StepAction.CLICK,
        intent=f"step {order}",
        status=status,
        **f,
    )
    session.add(step)
    await session.flush()
    return step


async def test_runs_require_login(anon_client: httpx.AsyncClient) -> None:
    rid = uuid.uuid4()
    for method, url in [
        ("GET", RUNS),
        ("GET", f"{RUNS}/{rid}"),
        ("POST", f"{RUNS}/{rid}/cancel"),
        ("GET", f"{RUNS}/{rid}/trace"),
        ("GET", f"{RUNS}/{rid}/downloads"),
        ("GET", f"{RUN_STEPS}/{rid}/screenshot"),
        ("GET", f"{RUN_STEPS}/{rid}/dom"),
    ]:
        response = await anon_client.request(method, url)
        assert response.status_code == 401, url
        assert response.json()["error"]["code"] == "unauthorized"


async def test_list_returns_newest_first_with_counts(
    client: httpx.AsyncClient, session: AsyncSession
) -> None:
    workflow = await _workflow(session)
    now = datetime.now(UTC)
    old = await _run(session, workflow, queued_at=now - timedelta(hours=2))
    new = await _run(session, workflow, status=RunStatus.RUNNING, queued_at=now)
    await _step(session, new, 1)
    await _step(session, new, 2, StepStatus.HEALED)
    session.add(RunDownload(run_id=new.id, step_order=2, filename="a.csv", path="a", size_bytes=1))
    await session.flush()

    body = (await client.get(RUNS)).json()

    assert [item["id"] for item in body["items"]] == [str(new.id), str(old.id)]
    assert body["total"] == 2
    first = body["items"][0]
    assert first["steps_total"] == 3
    assert first["steps_done"] == 2
    assert first["healed_count"] == 1
    assert first["download_count"] == 1
    assert first["has_trace"] is False
    assert "steps" not in first


async def test_list_filters_by_status_workflow_trigger_and_dates(
    client: httpx.AsyncClient, session: AsyncSession
) -> None:
    wf_a = await _workflow(session, "Alpha")
    wf_b = await _workflow(session, "Beta")
    now = datetime.now(UTC)
    ok = await _run(session, wf_a, status=RunStatus.SUCCESS, queued_at=now)
    bad = await _run(session, wf_b, status=RunStatus.FAILED, queued_at=now - timedelta(days=5))
    sched = await _run(
        session, wf_b, status=RunStatus.RUNNING, trigger=RunTrigger.SCHEDULED, queued_at=now
    )

    async def ids(query: str) -> set[str]:
        return {i["id"] for i in (await client.get(f"{RUNS}?{query}")).json()["items"]}

    assert await ids("status=failed,queued") == {str(bad.id)}
    assert await ids("status=success,failed") == {str(ok.id), str(bad.id)}
    assert await ids(f"workflow_id={wf_a.id}") == {str(ok.id)}
    assert await ids("trigger=scheduled") == {str(sched.id)}
    day = (now - timedelta(days=5)).date().isoformat()
    assert await ids(f"from={day}&to={day}") == {str(bad.id)}
    assert await ids(f"from={now.date().isoformat()}") == {str(ok.id), str(sched.id)}


async def test_list_search_matches_id_prefix_and_workflow_name(
    client: httpx.AsyncClient, session: AsyncSession
) -> None:
    wf = await _workflow(session, "Invoice upload")
    other = await _workflow(session, "Candidates")
    by_name = await _run(session, wf)
    by_id = await _run(session, other)

    named = (await client.get(RUNS, params={"q": "invoice"})).json()["items"]
    prefixed = (await client.get(RUNS, params={"q": str(by_id.id)[:8]})).json()["items"]
    wildcard = (await client.get(RUNS, params={"q": "%"})).json()["items"]

    assert [i["id"] for i in named] == [str(by_name.id)]
    assert [i["id"] for i in prefixed] == [str(by_id.id)]
    assert wildcard == []


async def test_list_paginates(client: httpx.AsyncClient, session: AsyncSession) -> None:
    now = datetime.now(UTC)
    for minutes in range(5):
        await _run(session, queued_at=now - timedelta(minutes=minutes))

    page_two = (await client.get(RUNS, params={"page": 2, "page_size": 2})).json()

    assert page_two["page"] == 2
    assert page_two["page_size"] == 2
    assert page_two["total"] == 5
    assert len(page_two["items"]) == 2


async def test_list_rejects_unknown_status(client: httpx.AsyncClient) -> None:
    response = await client.get(RUNS, params={"status": "bogus"})

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_error"


async def test_detail_includes_steps_in_order_with_flags(
    client: httpx.AsyncClient, session: AsyncSession
) -> None:
    run = await _run(session, await _workflow(session), trace_path="x")
    await _step(session, run, 2, StepStatus.FAILED, error="boom", dom_path="d.html")
    await _step(session, run, 1, value_preview="••••••", screenshot_path="s.png")

    body = (await client.get(f"{RUNS}/{run.id}")).json()

    assert [s["order"] for s in body["steps"]] == [1, 2]
    first, second = body["steps"]
    assert first["has_screenshot"] is True
    assert first["has_dom"] is False
    assert first["value_preview"] == "••••••"
    assert second["has_dom"] is True
    assert second["error"] == "boom"
    assert body["has_trace"] is True
    assert body["steps_total"] == 3


async def test_unknown_run_and_step_return_404(client: httpx.AsyncClient) -> None:
    rid = uuid.uuid4()

    for method, url in [
        ("GET", f"{RUNS}/{rid}"),
        ("POST", f"{RUNS}/{rid}/cancel"),
        ("GET", f"{RUNS}/{rid}/trace"),
        ("GET", f"{RUNS}/{rid}/downloads"),
        ("GET", f"{RUN_STEPS}/{rid}/screenshot"),
        ("GET", f"{RUN_STEPS}/{rid}/dom"),
    ]:
        response = await client.request(method, url)
        assert response.status_code == 404, url
        assert response.json()["error"]["code"] == "not_found"


@pytest.mark.parametrize("status", [RunStatus.QUEUED, RunStatus.RUNNING, RunStatus.PAUSED])
async def test_cancel_moves_unfinished_run_to_cancelled(
    client: httpx.AsyncClient, session: AsyncSession, status: RunStatus
) -> None:
    run = await _run(session, status=status, takeover_active=status == RunStatus.PAUSED)

    response = await client.post(f"{RUNS}/{run.id}/cancel")

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "cancelled"
    assert body["finished_at"] is not None
    assert body["takeover_active"] is False
    assert body["steps"] == []


@pytest.mark.parametrize("status", [RunStatus.SUCCESS, RunStatus.FAILED, RunStatus.CANCELLED])
async def test_cancel_finished_run_returns_409(
    client: httpx.AsyncClient, session: AsyncSession, status: RunStatus
) -> None:
    run = await _run(session, status=status)

    response = await client.post(f"{RUNS}/{run.id}/cancel")

    assert response.status_code == 409
    assert response.json()["error"]["code"] == "conflict"


async def test_trace_is_served_as_attachment(
    client: httpx.AsyncClient, session: AsyncSession, artifacts: Path
) -> None:
    run = await _run(session, trace_path=str(artifacts / "trace.zip"))
    (artifacts / "trace.zip").write_bytes(ZIP)

    response = await client.get(f"{RUNS}/{run.id}/trace")

    assert response.status_code == 200
    assert response.content == ZIP
    assert response.headers["content-type"] == "application/zip"
    assert response.headers["content-disposition"].startswith("attachment")
    assert response.headers["x-content-type-options"] == "nosniff"


async def test_trace_404_when_unfinished_missing_or_off(
    client: httpx.AsyncClient, session: AsyncSession, artifacts: Path
) -> None:
    (artifacts / "t.zip").write_bytes(ZIP)
    running = await _run(session, status=RunStatus.RUNNING, trace_path=str(artifacts / "t.zip"))
    no_trace = await _run(session)
    gone = await _run(session, trace_path=str(artifacts / "absent.zip"))

    for run in (running, no_trace, gone):
        assert (await client.get(f"{RUNS}/{run.id}/trace")).status_code == 404


async def test_screenshot_is_served_as_png_with_nosniff(
    client: httpx.AsyncClient, session: AsyncSession, artifacts: Path
) -> None:
    run = await _run(session)
    (artifacts / "s.png").write_bytes(PNG)
    step = await _step(session, run, 1, screenshot_path="s.png")

    response = await client.get(f"{RUN_STEPS}/{step.id}/screenshot")

    assert response.status_code == 200
    assert response.content == PNG
    assert response.headers["content-type"] == "image/png"
    assert response.headers["x-content-type-options"] == "nosniff"


async def test_dom_is_always_an_attachment_never_inline(
    client: httpx.AsyncClient, session: AsyncSession, artifacts: Path
) -> None:
    run = await _run(session)
    (artifacts / "dom.html").write_bytes(DOM)
    step = await _step(session, run, 1, dom_path="dom.html")

    response = await client.get(f"{RUN_STEPS}/{step.id}/dom")

    assert response.status_code == 200
    assert response.content == DOM
    assert response.headers["content-disposition"].startswith("attachment")
    assert response.headers["content-type"].startswith("text/html")
    assert response.headers["x-content-type-options"] == "nosniff"
    assert "sandbox" in response.headers["content-security-policy"]


async def test_artifact_paths_outside_the_artifacts_dir_are_refused(
    client: httpx.AsyncClient, session: AsyncSession, artifacts: Path, tmp_path: Path
) -> None:
    (tmp_path / "secret.txt").write_text("secret")
    run = await _run(session, trace_path=str(tmp_path / "secret.txt"))
    traversal = await _step(session, run, 1, screenshot_path="../secret.txt")
    absolute = await _step(session, run, 2, dom_path=str(tmp_path / "secret.txt"))

    assert (await client.get(f"{RUNS}/{run.id}/trace")).status_code == 404
    assert (await client.get(f"{RUN_STEPS}/{traversal.id}/screenshot")).status_code == 404
    assert (await client.get(f"{RUN_STEPS}/{absolute.id}/dom")).status_code == 404


async def test_step_artifacts_404_when_not_recorded_or_file_missing(
    client: httpx.AsyncClient, session: AsyncSession
) -> None:
    run = await _run(session)
    bare = await _step(session, run, 1)
    missing = await _step(session, run, 2, screenshot_path="nope.png", dom_path="nope.html")

    assert (await client.get(f"{RUN_STEPS}/{bare.id}/screenshot")).status_code == 404
    assert (await client.get(f"{RUN_STEPS}/{bare.id}/dom")).status_code == 404
    assert (await client.get(f"{RUN_STEPS}/{missing.id}/screenshot")).status_code == 404
    assert (await client.get(f"{RUN_STEPS}/{missing.id}/dom")).status_code == 404


async def test_downloads_list_and_file(
    client: httpx.AsyncClient, session: AsyncSession, artifacts: Path
) -> None:
    run = await _run(session)
    other = await _run(session)
    (artifacts / "inv.csv").write_text("a,b")
    row = RunDownload(
        run_id=run.id, step_order=3, filename="invoices.csv", path="inv.csv", size_bytes=3
    )
    session.add(row)
    await session.flush()

    listing = (await client.get(f"{RUNS}/{run.id}/downloads")).json()
    fetched = await client.get(f"{RUNS}/{run.id}/downloads/{row.id}")
    wrong_run = await client.get(f"{RUNS}/{other.id}/downloads/{row.id}")

    assert [(i["filename"], i["size_bytes"], i["step_order"]) for i in listing["items"]] == [
        ("invoices.csv", 3, 3)
    ]
    assert fetched.status_code == 200
    assert fetched.text == "a,b"
    assert fetched.headers["content-disposition"].startswith("attachment")
    assert wrong_run.status_code == 404
