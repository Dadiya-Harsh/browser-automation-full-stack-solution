import uuid
from collections.abc import AsyncIterator
from typing import Any

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_app_settings, get_db
from app.config import get_settings
from app.main import create_app
from app.models import Credential, Profile, Run, User, Workflow, WorkflowStep
from app.models.enums import ProfileType, RunStatus
from app.services import auth as auth_service

WORKFLOWS = "/api/workflows"
LOGIN = "/api/auth/login"
EMAIL = "workflows@autofill.local"
PASSWORD = "demo1234"
PORTAL_PASSWORD = "Sup3r-Secret-Portal-Pw"


@pytest.fixture
async def app(session: AsyncSession) -> FastAPI:
    application = create_app()

    async def _db() -> AsyncIterator[AsyncSession]:
        yield session

    application.dependency_overrides[get_db] = _db
    application.dependency_overrides[get_app_settings] = lambda: get_settings()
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


@pytest.fixture
async def credential(session: AsyncSession) -> Credential:
    row = Credential(
        name="portal",
        site_url="http://mock-portal",
        username="admin",
        password_encrypted=PORTAL_PASSWORD,
    )
    session.add(row)
    await session.flush()
    return row


@pytest.fixture
async def profile(session: AsyncSession) -> Profile:
    row = Profile(name="Rahul", type=ProfileType.CANDIDATE, data={"email": "r@x.io"}, files={})
    session.add(row)
    await session.flush()
    return row


def _goto() -> dict[str, Any]:
    return {
        "order": 1,
        "action": "goto",
        "options": {"url": "{{workflow.start_url}}"},
        "intent": "Open",
    }


def _fill(order: int = 2, **overrides: Any) -> dict[str, Any]:
    step: dict[str, Any] = {
        "order": order,
        "action": "fill",
        "selector": "#email",
        "value_template": "{{profile.email}}",
        "intent": "Email field",
    }
    step.update(overrides)
    return step


def _body(**overrides: Any) -> dict[str, Any]:
    body: dict[str, Any] = {
        "name": "Add candidate",
        "start_url": "http://mock-portal/login",
        "steps": [_goto(), _fill()],
    }
    body.update(overrides)
    return body


async def _create(client: httpx.AsyncClient, **overrides: Any) -> dict[str, Any]:
    response = await client.post(WORKFLOWS, json=_body(**overrides))
    assert response.status_code == 201, response.text
    return response.json()


def _assert_validation_error(response: httpx.Response) -> dict[str, Any]:
    assert response.status_code == 422, response.text
    error = response.json()["error"]
    assert error["code"] == "validation_error"
    return error


async def test_create_returns_workflow_with_sorted_steps(
    client: httpx.AsyncClient, credential: Credential, profile: Profile
) -> None:
    steps = [_fill(2), _goto()]

    body = await _create(
        client,
        credential_id=str(credential.id),
        profile_id=str(profile.id),
        schedule_cron="0 2 * * *",
        steps=steps,
    )

    assert body["step_count"] == 2
    assert [step["order"] for step in body["steps"]] == [1, 2]
    assert body["steps"][1]["timeout_ms"] == 8000
    assert body["steps"][1]["consecutive_failures"] == 0
    assert body["credential_id"] == str(credential.id)
    assert body["schedule_cron"] == "0 2 * * *"
    assert body["is_active"] is True
    assert body["breaker_tripped"] is False
    assert body["modal_handlers"] == []
    assert body["last_run"] is None


async def test_create_without_steps_is_allowed(client: httpx.AsyncClient) -> None:
    body = await _create(client, steps=[])

    assert body["steps"] == []
    assert body["step_count"] == 0


async def test_get_returns_workflow_with_steps(client: httpx.AsyncClient) -> None:
    created = await _create(client)

    response = await client.get(f"{WORKFLOWS}/{created['id']}")

    assert response.status_code == 200
    assert response.json() == created


async def test_get_unknown_returns_not_found_shape(client: httpx.AsyncClient) -> None:
    response = await client.get(f"{WORKFLOWS}/{uuid.uuid4()}")

    assert response.status_code == 404
    assert response.json()["error"]["code"] == "not_found"


async def test_list_paginates_filters_and_omits_steps(client: httpx.AsyncClient) -> None:
    for name in ("Alpha", "Beta", "Gamma"):
        await _create(client, name=name)
    beta = (await client.get(WORKFLOWS, params={"q": "bet"})).json()["items"][0]
    await client.patch(f"{WORKFLOWS}/{beta['id']}", json={"is_active": False})

    first = (await client.get(WORKFLOWS, params={"page": 1, "page_size": 2})).json()
    second = (await client.get(WORKFLOWS, params={"page": 2, "page_size": 2})).json()
    inactive = (await client.get(WORKFLOWS, params={"is_active": "false"})).json()
    searched = (await client.get(WORKFLOWS, params={"q": "alp"})).json()

    assert (first["page"], first["page_size"], first["total"]) == (1, 2, 3)
    assert len(first["items"]) == 2
    assert len(second["items"]) == 1
    assert "steps" not in first["items"][0]
    assert first["items"][0]["step_count"] == 2
    assert [item["name"] for item in inactive["items"]] == ["Beta"]
    assert [item["name"] for item in searched["items"]] == ["Alpha"]


async def test_list_rejects_bad_page_size(client: httpx.AsyncClient) -> None:
    response = await client.get(WORKFLOWS, params={"page_size": 101})

    _assert_validation_error(response)


async def test_list_shows_last_run(client: httpx.AsyncClient, session: AsyncSession) -> None:
    created = await _create(client)
    session.add(
        Run(workflow_id=uuid.UUID(created["id"]), workflow_name="x", status=RunStatus.SUCCESS)
    )
    await session.flush()

    items = (await client.get(WORKFLOWS)).json()["items"]

    assert items[0]["last_run"]["status"] == "success"


@pytest.mark.parametrize(
    ("overrides", "field"),
    [
        ({"schedule_cron": "not a cron"}, "schedule_cron"),
        ({"schedule_cron": "61 * * * *"}, "schedule_cron"),
        ({"start_url": "ftp://x"}, "start_url"),
        ({"name": ""}, "name"),
        ({"credential_id": str(uuid.uuid4())}, "credential_id"),
        ({"profile_id": str(uuid.uuid4())}, "profile_id"),
    ],
)
async def test_create_rejects_invalid_fields(
    client: httpx.AsyncClient, overrides: dict[str, Any], field: str
) -> None:
    response = await client.post(WORKFLOWS, json=_body(**overrides))

    error = _assert_validation_error(response)
    assert field in error["message"]


@pytest.mark.parametrize(
    ("step", "fragment"),
    [
        ({"order": 1, "action": "teleport", "intent": "x", "selector": "a"}, "action"),
        ({"order": 1, "action": "click", "intent": "Click it"}, "selector is required"),
        ({"order": 1, "action": "click", "selector": "a"}, "intent"),
        ({"order": 1, "action": "goto", "intent": "x"}, "options.url"),
        ({"order": 1, "action": "fill", "selector": "a", "intent": "x"}, "value_template"),
        (
            {
                "order": 1,
                "action": "select",
                "selector": "a",
                "intent": "x",
                "value_template": "v",
                "options": {"match": "text"},
            },
            "options.match",
        ),
        ({"order": 1, "action": "upload", "selector": "a", "intent": "x"}, "file_template"),
        (
            {
                "order": 1,
                "action": "download",
                "selector": "a",
                "intent": "x",
                "options": {"save_as": "../etc/passwd"},
            },
            "save_as",
        ),
        (
            {
                "order": 1,
                "action": "wait_for",
                "selector": "a",
                "intent": "x",
                "options": {"state": "sleeping"},
            },
            "options.state",
        ),
        ({"order": 1, "action": "extract_table", "selector": "a", "intent": "x"}, "output_key"),
        ({"order": 1, "action": "paginate", "selector": "a", "intent": "x"}, "next_selector"),
        (
            {
                "order": 1,
                "action": "paginate",
                "selector": "a",
                "intent": "x",
                "options": {"next_selector": "a.next", "max_pages": 0},
            },
            "max_pages",
        ),
        ({"order": 1, "action": "assert_text", "selector": "a", "intent": "x"}, "expected"),
        (
            {
                "order": 1,
                "action": "click",
                "selector": "a",
                "intent": "x",
                "options": {"bogus": 1},
            },
            "unknown keys",
        ),
        (_fill(1, value_template="{{profile.email"), "unbalanced"),
        (_fill(1, value_template="{{nope.email}}"), "unknown template key"),
        (_fill(1, value_template="{{credential.token}}"), "unknown template key"),
        (_fill(1, value_template="{{ profile.a b }}"), "invalid template key"),
        ({"order": 0, "action": "click", "selector": "a", "intent": "x"}, "order"),
    ],
)
async def test_create_rejects_invalid_step(
    client: httpx.AsyncClient, step: dict[str, Any], fragment: str
) -> None:
    response = await client.post(WORKFLOWS, json=_body(steps=[step]))

    error = _assert_validation_error(response)
    assert fragment in error["message"]
    assert error["message"].startswith("steps.0")


async def test_create_rejects_duplicate_step_orders(client: httpx.AsyncClient) -> None:
    response = await client.post(WORKFLOWS, json=_body(steps=[_fill(1), _fill(1)]))

    assert "unique" in _assert_validation_error(response)["message"]


async def test_create_rejects_credential_template_without_credential(
    client: httpx.AsyncClient,
) -> None:
    step = _fill(1, value_template="{{credential.username}}")

    response = await client.post(WORKFLOWS, json=_body(steps=[step]))

    assert "credential" in _assert_validation_error(response)["message"]


async def test_create_accepts_credential_templates_when_linked(
    client: httpx.AsyncClient, credential: Credential
) -> None:
    steps = [
        _fill(1, value_template="{{credential.username}}"),
        _fill(2, selector="#pw", value_template="{{credential.password}}"),
    ]

    body = await _create(client, credential_id=str(credential.id), steps=steps)

    assert body["steps"][1]["value_template"] == "{{credential.password}}"
    assert PORTAL_PASSWORD not in str(body)


async def test_password_template_is_rejected_in_options(
    client: httpx.AsyncClient, credential: Credential
) -> None:
    step = {
        "order": 1,
        "action": "assert_text",
        "selector": "body",
        "intent": "x",
        "options": {"expected": "{{credential.password}}"},
    }

    response = await client.post(
        WORKFLOWS, json=_body(credential_id=str(credential.id), steps=[step])
    )

    assert "can't use" in _assert_validation_error(response)["message"]


async def test_patch_updates_subset_and_can_clear_links(
    client: httpx.AsyncClient, credential: Credential
) -> None:
    created = await _create(client, credential_id=str(credential.id))

    response = await client.patch(
        f"{WORKFLOWS}/{created['id']}",
        json={"name": "Renamed", "description": "d", "credential_id": None, "headed": True},
    )

    assert response.status_code == 200
    body = response.json()
    assert (body["name"], body["description"], body["headed"]) == ("Renamed", "d", True)
    assert body["credential_id"] is None
    assert body["start_url"] == created["start_url"]
    assert "steps" not in body


async def test_patch_rejects_unlinking_credential_used_by_steps(
    client: httpx.AsyncClient, credential: Credential
) -> None:
    created = await _create(
        client,
        credential_id=str(credential.id),
        steps=[_fill(1, value_template="{{credential.username}}")],
    )

    response = await client.patch(f"{WORKFLOWS}/{created['id']}", json={"credential_id": None})

    _assert_validation_error(response)


@pytest.mark.parametrize(
    "payload",
    [
        {"name": None},
        {"is_active": None},
        {"schedule_cron": "bad"},
        {"profile_id": str(uuid.uuid4())},
    ],
)
async def test_patch_rejects_invalid_values(
    client: httpx.AsyncClient, payload: dict[str, Any]
) -> None:
    created = await _create(client)

    response = await client.patch(f"{WORKFLOWS}/{created['id']}", json=payload)

    _assert_validation_error(response)


async def test_patch_unknown_returns_not_found(client: httpx.AsyncClient) -> None:
    response = await client.patch(f"{WORKFLOWS}/{uuid.uuid4()}", json={"name": "x"})

    assert response.status_code == 404


async def test_delete_removes_workflow_and_keeps_runs(
    client: httpx.AsyncClient, session: AsyncSession
) -> None:
    created = await _create(client)
    run = Run(
        workflow_id=uuid.UUID(created["id"]),
        workflow_name=created["name"],
        status=RunStatus.SUCCESS,
    )
    session.add(run)
    await session.flush()

    response = await client.delete(f"{WORKFLOWS}/{created['id']}")
    await session.refresh(run)

    assert response.status_code == 204
    assert (await client.get(f"{WORKFLOWS}/{created['id']}")).status_code == 404
    assert run.workflow_id is None
    assert run.workflow_name == "Add candidate"
    remaining = await session.scalars(select(WorkflowStep))
    assert list(remaining) == []


@pytest.mark.parametrize("run_status", [RunStatus.RUNNING, RunStatus.PAUSED])
async def test_delete_and_put_steps_conflict_while_run_active(
    client: httpx.AsyncClient, session: AsyncSession, run_status: RunStatus
) -> None:
    created = await _create(client)
    session.add(Run(workflow_id=uuid.UUID(created["id"]), workflow_name="x", status=run_status))
    await session.flush()

    deleted = await client.delete(f"{WORKFLOWS}/{created['id']}")
    replaced = await client.put(f"{WORKFLOWS}/{created['id']}/steps", json={"steps": []})

    for response in (deleted, replaced):
        assert response.status_code == 409
        assert response.json()["error"]["code"] == "conflict"


async def test_put_steps_updates_creates_and_deletes(client: httpx.AsyncClient) -> None:
    created = await _create(client)
    goto_id, fill_id = (step["id"] for step in created["steps"])
    payload = {
        "steps": [
            {**_fill(1, intent="Moved up"), "id": fill_id},
            {"order": 2, "action": "click", "selector": "button", "intent": "Submit"},
        ]
    }

    response = await client.put(f"{WORKFLOWS}/{created['id']}/steps", json=payload)

    assert response.status_code == 200
    steps = response.json()["steps"]
    assert [(s["order"], s["action"]) for s in steps] == [(1, "fill"), (2, "click")]
    assert steps[0]["id"] == fill_id
    assert steps[0]["intent"] == "Moved up"
    assert goto_id not in {s["id"] for s in steps}
    assert (await client.get(f"{WORKFLOWS}/{created['id']}")).json()["step_count"] == 2


async def test_put_steps_can_swap_orders(client: httpx.AsyncClient) -> None:
    created = await _create(client)
    goto_id, fill_id = (step["id"] for step in created["steps"])
    payload = {
        "steps": [
            {**_fill(1), "id": fill_id},
            {**_goto(), "order": 2, "id": goto_id},
        ]
    }

    response = await client.put(f"{WORKFLOWS}/{created['id']}/steps", json=payload)

    assert response.status_code == 200
    assert [s["id"] for s in response.json()["steps"]] == [fill_id, goto_id]


async def test_put_steps_is_atomic_on_validation_error(client: httpx.AsyncClient) -> None:
    created = await _create(client)
    payload = {"steps": [_fill(1), {"order": 2, "action": "click", "intent": "no selector"}]}

    response = await client.put(f"{WORKFLOWS}/{created['id']}/steps", json=payload)

    _assert_validation_error(response)
    assert (await client.get(f"{WORKFLOWS}/{created['id']}")).json()["steps"] == created["steps"]


async def test_put_steps_rejects_step_from_another_workflow(client: httpx.AsyncClient) -> None:
    first = await _create(client)
    second = await _create(client, name="Other")
    foreign_id = second["steps"][0]["id"]

    response = await client.put(
        f"{WORKFLOWS}/{first['id']}/steps", json={"steps": [{**_fill(1), "id": foreign_id}]}
    )

    _assert_validation_error(response)
    assert (await client.get(f"{WORKFLOWS}/{second['id']}")).json()["steps"] == second["steps"]


async def test_put_steps_rejects_credential_template_without_credential(
    client: httpx.AsyncClient,
) -> None:
    created = await _create(client)
    steps = [_fill(1, value_template="{{credential.password}}")]

    response = await client.put(f"{WORKFLOWS}/{created['id']}/steps", json={"steps": steps})

    _assert_validation_error(response)


async def test_put_steps_unknown_workflow_returns_not_found(client: httpx.AsyncClient) -> None:
    response = await client.put(f"{WORKFLOWS}/{uuid.uuid4()}/steps", json={"steps": []})

    assert response.status_code == 404


async def test_duplicate_copies_steps_and_clears_schedule(
    client: httpx.AsyncClient, credential: Credential
) -> None:
    created = await _create(
        client, credential_id=str(credential.id), schedule_cron="0 2 * * *", headed=True
    )

    response = await client.post(f"{WORKFLOWS}/{created['id']}/duplicate", json={"name": "Copy"})

    assert response.status_code == 201
    body = response.json()
    assert body["id"] != created["id"]
    assert body["name"] == "Copy"
    assert body["schedule_cron"] is None
    assert body["credential_id"] == str(credential.id)
    assert body["headed"] is True
    assert [(s["order"], s["action"], s["intent"]) for s in body["steps"]] == [
        (s["order"], s["action"], s["intent"]) for s in created["steps"]
    ]
    assert {s["id"] for s in body["steps"]}.isdisjoint({s["id"] for s in created["steps"]})


async def test_duplicate_without_body_uses_default_name(client: httpx.AsyncClient) -> None:
    created = await _create(client)

    response = await client.post(f"{WORKFLOWS}/{created['id']}/duplicate")

    assert response.status_code == 201
    assert response.json()["name"] == "Add candidate (copy)"


async def test_duplicate_unknown_returns_not_found(client: httpx.AsyncClient) -> None:
    response = await client.post(f"{WORKFLOWS}/{uuid.uuid4()}/duplicate")

    assert response.status_code == 404


async def test_run_inserts_queued_run(
    client: httpx.AsyncClient, session: AsyncSession, profile: Profile
) -> None:
    created = await _create(client, profile_id=str(profile.id))

    response = await client.post(f"{WORKFLOWS}/{created['id']}/run")

    assert response.status_code == 202
    body = response.json()
    assert body["status"] == "queued"
    run = await session.get(Run, uuid.UUID(body["run_id"]))
    assert run is not None
    assert run.status == RunStatus.QUEUED
    assert run.workflow_id == uuid.UUID(created["id"])
    assert run.workflow_name == "Add candidate"
    assert run.profile_id == profile.id


async def test_run_accepts_profile_override(
    client: httpx.AsyncClient, session: AsyncSession, profile: Profile
) -> None:
    created = await _create(client)

    response = await client.post(
        f"{WORKFLOWS}/{created['id']}/run", json={"profile_id": str(profile.id), "headed": True}
    )

    assert response.status_code == 202
    run = await session.get(Run, uuid.UUID(response.json()["run_id"]))
    assert run is not None
    assert run.profile_id == profile.id


@pytest.mark.parametrize(
    ("body", "expected"),
    [(None, None), ({}, None), ({"headed": True}, True), ({"headed": False}, False)],
)
async def test_run_records_the_headed_request(
    client: httpx.AsyncClient,
    session: AsyncSession,
    body: dict[str, bool] | None,
    expected: bool | None,
) -> None:
    created = await _create(client)

    response = await client.post(f"{WORKFLOWS}/{created['id']}/run", json=body)

    assert response.status_code == 202
    run = await session.get(Run, uuid.UUID(response.json()["run_id"]))
    assert run is not None
    assert run.headed is expected


async def test_run_rejects_unknown_profile_override(client: httpx.AsyncClient) -> None:
    created = await _create(client)

    response = await client.post(
        f"{WORKFLOWS}/{created['id']}/run", json={"profile_id": str(uuid.uuid4())}
    )

    _assert_validation_error(response)


async def test_run_conflicts_when_inactive_or_breaker_tripped(
    client: httpx.AsyncClient, session: AsyncSession
) -> None:
    inactive = await _create(client, name="Inactive")
    tripped = await _create(client, name="Tripped")
    await client.patch(f"{WORKFLOWS}/{inactive['id']}", json={"is_active": False})
    workflow = await session.get(Workflow, uuid.UUID(tripped["id"]))
    assert workflow is not None
    workflow.breaker_tripped = True
    await session.flush()

    for workflow_id in (inactive["id"], tripped["id"]):
        response = await client.post(f"{WORKFLOWS}/{workflow_id}/run")
        assert response.status_code == 409
        assert response.json()["error"]["code"] == "conflict"
    runs = await session.scalars(select(Run))
    assert list(runs) == []


async def test_run_conflict_names_the_breaker_when_it_also_deactivated_the_workflow(
    client: httpx.AsyncClient, session: AsyncSession
) -> None:
    created = await _create(client, name="Tripped and off")
    workflow = await session.get(Workflow, uuid.UUID(created["id"]))
    assert workflow is not None
    workflow.breaker_tripped = True
    workflow.is_active = False
    await session.flush()

    response = await client.post(f"{WORKFLOWS}/{created['id']}/run")

    assert response.status_code == 409
    assert "circuit breaker" in response.json()["error"]["message"]


async def test_run_unknown_returns_not_found(client: httpx.AsyncClient) -> None:
    response = await client.post(f"{WORKFLOWS}/{uuid.uuid4()}/run")

    assert response.status_code == 404


async def test_reset_breaker_clears_flags_and_counters(
    client: httpx.AsyncClient, session: AsyncSession
) -> None:
    created = await _create(client)
    workflow = await session.get(Workflow, uuid.UUID(created["id"]))
    assert workflow is not None
    workflow.breaker_tripped = True
    workflow.is_active = False
    for step in await session.scalars(select(WorkflowStep)):
        step.consecutive_failures = 3
    await session.flush()

    response = await client.post(f"{WORKFLOWS}/{created['id']}/reset-breaker")

    assert response.status_code == 200
    body = response.json()
    assert (body["breaker_tripped"], body["is_active"]) == (False, True)
    detail = (await client.get(f"{WORKFLOWS}/{created['id']}")).json()
    assert [s["consecutive_failures"] for s in detail["steps"]] == [0, 0]


async def test_reset_breaker_of_a_missing_workflow_returns_404(client: httpx.AsyncClient) -> None:
    response = await client.post(f"{WORKFLOWS}/{uuid.uuid4()}/reset-breaker")

    assert response.status_code == 404


async def test_endpoints_require_login(anon_client: httpx.AsyncClient) -> None:
    some_id = uuid.uuid4()
    responses = [
        await anon_client.get(WORKFLOWS),
        await anon_client.post(WORKFLOWS, json=_body()),
        await anon_client.get(f"{WORKFLOWS}/{some_id}"),
        await anon_client.patch(f"{WORKFLOWS}/{some_id}", json={"name": "x"}),
        await anon_client.delete(f"{WORKFLOWS}/{some_id}"),
        await anon_client.put(f"{WORKFLOWS}/{some_id}/steps", json={"steps": []}),
        await anon_client.post(f"{WORKFLOWS}/{some_id}/duplicate"),
        await anon_client.post(f"{WORKFLOWS}/{some_id}/run"),
        await anon_client.post(f"{WORKFLOWS}/{some_id}/reset-breaker"),
    ]

    for response in responses:
        assert response.status_code == 401
        assert response.json()["error"]["code"] == "unauthorized"
