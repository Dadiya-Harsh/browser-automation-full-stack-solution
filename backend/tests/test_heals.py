import json
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import HealEvent, Run, Workflow, WorkflowStep
from app.models.enums import HealKind, HealSource, StepStatus
from tests.test_runs import (  # noqa: F401  (fixtures are shared with the run tests)
    RUN_STEPS,
    _run,
    _step,
    _workflow,
    anon_client,
    app,
    artifacts,
    client,
)

HEALS = "/api/heals"
OLD = "button#submit"
NEW = "#save-btn"
PRUNED = {
    "token_estimate": 1840,
    "element_count": 2,
    "lines": ['[12] button#save-btn "Save" (form: Add)', '[13] button.cancel "Cancel"'],
}


async def _healed_step(
    session: AsyncSession, workflow: Workflow, order: int = 1, *, selector: str = NEW
) -> WorkflowStep:
    step = WorkflowStep(
        workflow_id=workflow.id,
        order=order + 10,
        action="click",
        selector=selector,
        fallback_selectors=[OLD, "a.other"],
        intent="Submit button",
    )
    session.add(step)
    await session.flush()
    return step


async def _heal(
    session: AsyncSession,
    workflow: Workflow,
    step: WorkflowStep | None,
    run: Run | None = None,
    **fields: object,
) -> HealEvent:
    values: dict[str, object] = {
        "workflow_id": workflow.id,
        "step_id": step.id if step else None,
        "run_id": run.id if run else None,
        "kind": HealKind.SELECTOR,
        "source": HealSource.AI,
        "old_selector": OLD,
        "new_selector": NEW,
        "chosen_element": '[12] button#save-btn "Save"',
        "reason": "Text changed",
        "confidence": 0.86,
        "provider": "groq",
        "model": "m",
        "prompt_tokens": 100,
        "completion_tokens": 5,
        "verified": True,
    }
    values.update(fields)
    event = HealEvent(**values)
    session.add(event)
    await session.flush()
    await session.refresh(event)
    return event


async def test_heals_require_login(anon_client: httpx.AsyncClient) -> None:  # noqa: F811
    hid = uuid.uuid4()
    for method, url in [
        ("GET", HEALS),
        ("GET", f"{HEALS}/{hid}"),
        ("POST", f"{HEALS}/{hid}/rollback"),
        ("GET", f"{RUN_STEPS}/{hid}"),
        ("GET", f"{RUN_STEPS}/{hid}/pruned-dom"),
    ]:
        response = await anon_client.request(method, url)
        assert response.status_code == 401, url


async def test_unknown_heal_and_step_return_404(client: httpx.AsyncClient) -> None:  # noqa: F811
    missing = uuid.uuid4()
    for method, url in [
        ("GET", f"{HEALS}/{missing}"),
        ("POST", f"{HEALS}/{missing}/rollback"),
        ("GET", f"{RUN_STEPS}/{missing}"),
        ("GET", f"{RUN_STEPS}/{missing}/pruned-dom"),
    ]:
        response = await client.request(method, url)
        assert response.status_code == 404, url
        assert response.json()["error"]["code"] == "not_found"


async def test_list_returns_newest_first_with_diff_and_context(
    client: httpx.AsyncClient,  # noqa: F811
    session: AsyncSession,
) -> None:
    workflow = await _workflow(session, "Add candidate")
    step = await _healed_step(session, workflow)
    older = await _heal(session, workflow, step)
    newer = await _heal(session, workflow, step, new_selector="#b", verified=False)
    older.created_at = datetime.now(UTC) - timedelta(hours=1)
    await session.flush()

    body = (await client.get(HEALS)).json()

    assert [i["id"] for i in body["items"]] == [str(newer.id), str(older.id)]
    assert body["total"] == 2
    item = body["items"][1]
    assert item["workflow_name"] == "Add candidate"
    assert item["step_intent"] == "Submit button"
    assert item["step_order"] == 11
    assert (item["old_selector"], item["new_selector"]) == (OLD, NEW)
    assert item["chosen_element"] == '[12] button#save-btn "Save"'
    assert item["confidence"] == 0.86
    assert (item["provider"], item["model"]) == ("groq", "m")
    assert (item["prompt_tokens"], item["completion_tokens"]) == (100, 5)
    assert item["verified"] is True
    assert item["rolled_back"] is False
    assert "pruned_dom" not in item


async def test_list_filters_and_paginates(
    client: httpx.AsyncClient,  # noqa: F811
    session: AsyncSession,
) -> None:
    wf_a, wf_b = await _workflow(session, "A"), await _workflow(session, "B")
    await _heal(session, wf_a, None)
    modal = await _heal(session, wf_b, None, kind=HealKind.MODAL, old_selector=None)
    bad = await _heal(session, wf_b, None, verified=False, rejected_reason="matched 3 elements")
    old = await _heal(session, wf_a, None)
    old.created_at = datetime.now(UTC) - timedelta(days=5)
    await session.flush()

    async def ids(query: str) -> set[str]:
        return {i["id"] for i in (await client.get(f"{HEALS}?{query}")).json()["items"]}

    assert await ids(f"workflow_id={wf_b.id}") == {str(modal.id), str(bad.id)}
    assert await ids("kind=modal") == {str(modal.id)}
    assert await ids("verified=false") == {str(bad.id)}
    day = (datetime.now(UTC) - timedelta(days=5)).date().isoformat()
    assert await ids(f"from={day}&to={day}") == {str(old.id)}
    assert str(old.id) not in await ids(f"from={datetime.now(UTC).date().isoformat()}")
    page = (await client.get(f"{HEALS}?page=2&page_size=3")).json()
    assert (page["page"], page["page_size"], page["total"], len(page["items"])) == (2, 3, 4, 1)
    assert (await client.get(f"{HEALS}?page_size=101")).status_code == 422
    assert (await client.get(f"{HEALS}?kind=bogus")).status_code == 422


async def test_detail_includes_rejected_reason_and_pruned_dom(
    client: httpx.AsyncClient,  # noqa: F811
    session: AsyncSession,
    artifacts: Path,  # noqa: F811
) -> None:
    workflow = await _workflow(session)
    run = await _run(session, workflow)
    heal = await _heal(session, workflow, None, run, verified=False, rejected_reason="no match")
    (artifacts / "pruned.json").write_text(json.dumps(PRUNED), encoding="utf-8")
    await _step(session, run, 1, StepStatus.HEALED, heal_id=heal.id, pruned_dom_path="pruned.json")

    body = (await client.get(f"{HEALS}/{heal.id}")).json()

    assert body["rejected_reason"] == "no match"
    assert body["verified"] is False
    assert body["run_id"] == str(run.id)
    assert body["pruned_dom"] == PRUNED


async def test_detail_pruned_dom_is_null_when_not_recorded(
    client: httpx.AsyncClient,  # noqa: F811
    session: AsyncSession,
) -> None:
    workflow = await _workflow(session)
    heal = await _heal(session, workflow, None)

    body = (await client.get(f"{HEALS}/{heal.id}")).json()

    assert body["pruned_dom"] is None


async def test_rollback_selector_restores_old_and_moves_new_to_front(
    client: httpx.AsyncClient,  # noqa: F811
    session: AsyncSession,
) -> None:
    workflow = await _workflow(session)
    step = await _healed_step(session, workflow)
    heal = await _heal(session, workflow, step)

    response = await client.post(f"{HEALS}/{heal.id}/rollback")

    assert response.status_code == 200
    assert response.json()["rolled_back"] is True
    await session.refresh(step)
    assert step.selector == OLD
    assert step.fallback_selectors == [NEW, "a.other"]


async def test_rollback_twice_is_a_no_op(
    client: httpx.AsyncClient,  # noqa: F811
    session: AsyncSession,
) -> None:
    workflow = await _workflow(session)
    step = await _healed_step(session, workflow)
    heal = await _heal(session, workflow, step)
    await client.post(f"{HEALS}/{heal.id}/rollback")

    again = await client.post(f"{HEALS}/{heal.id}/rollback")

    assert again.status_code == 200
    assert again.json()["rolled_back"] is True
    await session.refresh(step)
    assert (step.selector, step.fallback_selectors) == (OLD, [NEW, "a.other"])


async def _heal_then_flip_back(
    session: AsyncSession, workflow: Workflow, **newer_fields: object
) -> tuple[WorkflowStep, HealEvent, HealEvent]:
    """A->B heal, then a later B->A heal; the step ends on NEW, matching the first heal."""
    step = await _healed_step(session, workflow, selector=NEW)
    first = await _heal(session, workflow, step)
    first.created_at = datetime.now(UTC) - timedelta(hours=1)
    newer = await _heal(session, workflow, step, old_selector=NEW, new_selector=OLD, **newer_fields)
    await session.flush()
    return step, first, newer


async def test_rollback_conflicts_when_a_newer_heal_exists(
    client: httpx.AsyncClient,  # noqa: F811
    session: AsyncSession,
) -> None:
    workflow = await _workflow(session)
    step, first, _newer = await _heal_then_flip_back(session, workflow)

    response = await client.post(f"{HEALS}/{first.id}/rollback")

    assert response.status_code == 409
    assert response.json()["error"]["code"] == "conflict"
    await session.refresh(step)
    await session.refresh(first)
    assert step.selector == NEW
    assert first.rolled_back is False


async def test_rollback_ignores_a_newer_heal_that_was_rejected(
    client: httpx.AsyncClient,  # noqa: F811
    session: AsyncSession,
) -> None:
    workflow = await _workflow(session)
    step, first, _newer = await _heal_then_flip_back(
        session, workflow, verified=False, rejected_reason="matched 3 elements"
    )

    response = await client.post(f"{HEALS}/{first.id}/rollback")

    assert response.status_code == 200
    await session.refresh(step)
    assert step.selector == OLD


async def test_rollback_ignores_a_newer_heal_that_was_rolled_back(
    client: httpx.AsyncClient,  # noqa: F811
    session: AsyncSession,
) -> None:
    workflow = await _workflow(session)
    step, first, _newer = await _heal_then_flip_back(session, workflow, rolled_back=True)

    response = await client.post(f"{HEALS}/{first.id}/rollback")

    assert response.status_code == 200
    await session.refresh(step)
    assert step.selector == OLD


async def test_rollback_conflicts_when_the_selector_was_edited_since(
    client: httpx.AsyncClient,  # noqa: F811
    session: AsyncSession,
) -> None:
    workflow = await _workflow(session)
    step = await _healed_step(session, workflow, selector="#edited-by-hand")
    heal = await _heal(session, workflow, step)

    response = await client.post(f"{HEALS}/{heal.id}/rollback")

    assert response.status_code == 409
    await session.refresh(heal)
    assert heal.rolled_back is False


async def test_rollback_rejected_heal_and_deleted_step_conflict(
    client: httpx.AsyncClient,  # noqa: F811
    session: AsyncSession,
) -> None:
    workflow = await _workflow(session)
    step = await _healed_step(session, workflow)
    rejected = await _heal(session, workflow, step, verified=False, rejected_reason="x")
    orphan = await _heal(session, workflow, None)

    assert (await client.post(f"{HEALS}/{rejected.id}/rollback")).status_code == 409
    assert (await client.post(f"{HEALS}/{orphan.id}/rollback")).status_code == 409


async def test_rollback_modal_heal_removes_only_its_handler(
    client: httpx.AsyncClient,  # noqa: F811
    session: AsyncSession,
) -> None:
    workflow = await _workflow(session)
    mine, other = uuid.uuid4(), uuid.uuid4()
    workflow.modal_handlers = [
        {"id": str(mine), "detect_selector": "#m", "close_selector": "#x"},
        {"id": str(other), "detect_selector": "#n", "close_selector": "#y"},
    ]
    heal = await _heal(
        session,
        workflow,
        None,
        kind=HealKind.MODAL,
        old_selector=None,
        new_selector="#x",
        modal_handler_id=mine,
    )
    await session.flush()

    first = await client.post(f"{HEALS}/{heal.id}/rollback")
    second = await client.post(f"{HEALS}/{heal.id}/rollback")

    assert first.status_code == second.status_code == 200
    assert first.json()["rolled_back"] is True
    await session.refresh(workflow)
    assert [h["id"] for h in workflow.modal_handlers] == [str(other)]


async def _modal_heal(
    session: AsyncSession, workflow: Workflow, handler_id: uuid.UUID | None, **fields: object
) -> HealEvent:
    return await _heal(
        session,
        workflow,
        None,
        kind=HealKind.MODAL,
        old_selector=None,
        new_selector="#x",
        modal_handler_id=handler_id,
        **fields,
    )


async def test_rollback_modal_persists_rolled_back(
    client: httpx.AsyncClient,  # noqa: F811
    session: AsyncSession,
) -> None:
    workflow = await _workflow(session)
    handler = uuid.uuid4()
    workflow.modal_handlers = [
        {"id": str(handler), "detect_selector": "#m", "close_selector": "#x"}
    ]
    heal = await _modal_heal(session, workflow, handler)
    await session.flush()

    await client.post(f"{HEALS}/{heal.id}/rollback")

    await session.refresh(heal)
    assert heal.rolled_back is True
    assert (await client.get(f"{HEALS}/{heal.id}")).json()["rolled_back"] is True


async def test_rollback_modal_marks_heals_sharing_the_handler(
    client: httpx.AsyncClient,  # noqa: F811
    session: AsyncSession,
) -> None:
    workflow = await _workflow(session)
    other_workflow = await _workflow(session, "Other")
    shared, unrelated = uuid.uuid4(), uuid.uuid4()
    workflow.modal_handlers = [
        {"id": str(shared), "detect_selector": "#m", "close_selector": "#x"},
        {"id": str(unrelated), "detect_selector": "#n", "close_selector": "#y"},
    ]
    first = await _modal_heal(session, workflow, shared)
    sibling = await _modal_heal(session, workflow, shared)
    other_handler = await _modal_heal(session, workflow, unrelated)
    # Same id in another workflow must stay untouched.
    elsewhere = await _modal_heal(session, other_workflow, shared)
    await session.flush()

    response = await client.post(f"{HEALS}/{first.id}/rollback")

    assert response.status_code == 200
    for event in (first, sibling, other_handler, elsewhere):
        await session.refresh(event)
    assert (first.rolled_back, sibling.rolled_back) == (True, True)
    assert (other_handler.rolled_back, elsewhere.rolled_back) == (False, False)
    # The sibling is already rolled back, so repeating it is the usual no-op 200.
    assert (await client.post(f"{HEALS}/{sibling.id}/rollback")).status_code == 200
    await session.refresh(workflow)
    assert [h["id"] for h in workflow.modal_handlers] == [str(unrelated)]


async def test_rollback_modal_conflicts_when_the_handler_is_already_gone(
    client: httpx.AsyncClient,  # noqa: F811
    session: AsyncSession,
) -> None:
    workflow = await _workflow(session)
    workflow.modal_handlers = []
    heal = await _modal_heal(session, workflow, uuid.uuid4())
    await session.flush()

    response = await client.post(f"{HEALS}/{heal.id}/rollback")

    assert response.status_code == 409
    await session.refresh(heal)
    assert heal.rolled_back is False


async def test_rollback_modal_conflicts_without_a_handler_id(
    client: httpx.AsyncClient,  # noqa: F811
    session: AsyncSession,
) -> None:
    workflow = await _workflow(session)
    heal = await _modal_heal(session, workflow, None)

    response = await client.post(f"{HEALS}/{heal.id}/rollback")

    assert response.status_code == 409
    await session.refresh(heal)
    assert heal.rolled_back is False


async def test_selector_rollback_leaves_last_healed_at_alone(
    client: httpx.AsyncClient,  # noqa: F811
    session: AsyncSession,
) -> None:
    workflow = await _workflow(session)
    step = await _healed_step(session, workflow)
    stamp = datetime.now(UTC) - timedelta(minutes=5)
    step.last_healed_at = stamp
    heal = await _heal(session, workflow, step)
    await session.flush()

    await client.post(f"{HEALS}/{heal.id}/rollback")

    await session.refresh(step)
    assert step.last_healed_at == stamp


async def test_list_rejects_from_later_than_to(client: httpx.AsyncClient) -> None:  # noqa: F811
    response = await client.get(f"{HEALS}?from=2026-02-02&to=2026-02-01")

    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_error"


async def test_run_step_detail_falls_back_to_the_short_error(
    client: httpx.AsyncClient,  # noqa: F811
    session: AsyncSession,
) -> None:
    workflow = await _workflow(session)
    run = await _run(session, workflow)
    step = await _step(session, run, 1, StepStatus.FAILED, error="heal_budget_exhausted")

    body = (await client.get(f"{RUN_STEPS}/{step.id}")).json()

    assert body["error_detail"] == "heal_budget_exhausted"


async def test_run_step_detail_has_error_detail_and_heal(
    client: httpx.AsyncClient,  # noqa: F811
    session: AsyncSession,
) -> None:
    workflow = await _workflow(session)
    run = await _run(session, workflow)
    heal = await _heal(session, workflow, None, run)
    step = await _step(
        session,
        run,
        1,
        StepStatus.HEALED,
        heal_id=heal.id,
        error_detail="TimeoutError: not found",
        page_url="http://portal.test/new?v=2",
    )
    plain = await _step(session, run, 2)

    body = (await client.get(f"{RUN_STEPS}/{step.id}")).json()
    bare = (await client.get(f"{RUN_STEPS}/{plain.id}")).json()

    assert body["error_detail"] == "TimeoutError: not found"
    assert body["page_url"] == "http://portal.test/new?v=2"
    assert body["heal_id"] == str(heal.id)
    assert body["heal"]["id"] == str(heal.id)
    assert body["heal"]["new_selector"] == NEW
    assert bare["heal"] is None
    assert bare["order"] == 2


async def test_pruned_dom_endpoint_returns_the_saved_list(
    client: httpx.AsyncClient,  # noqa: F811
    session: AsyncSession,
    artifacts: Path,  # noqa: F811
) -> None:
    run = await _run(session)
    (artifacts / "p.json").write_text(json.dumps(PRUNED), encoding="utf-8")
    step = await _step(session, run, 1, pruned_dom_path="p.json")

    response = await client.get(f"{RUN_STEPS}/{step.id}/pruned-dom")

    assert response.status_code == 200
    assert response.json() == PRUNED


async def test_pruned_dom_404_when_missing_or_outside_artifacts_dir(
    client: httpx.AsyncClient,  # noqa: F811
    session: AsyncSession,
    artifacts: Path,  # noqa: F811
) -> None:
    (artifacts.parent / "secret.json").write_text(json.dumps(PRUNED), encoding="utf-8")
    run = await _run(session)
    none = await _step(session, run, 1)
    gone = await _step(session, run, 2, pruned_dom_path="nope.json")
    escape = await _step(session, run, 3, pruned_dom_path="../secret.json")
    absolute = await _step(session, run, 4, pruned_dom_path=str(artifacts.parent / "secret.json"))

    for step in (none, gone, escape, absolute):
        response = await client.get(f"{RUN_STEPS}/{step.id}/pruned-dom")
        assert response.status_code == 404, step.step_order


async def test_malformed_pruned_dom_is_a_500_not_a_leak(
    client: httpx.AsyncClient,  # noqa: F811
    session: AsyncSession,
    artifacts: Path,  # noqa: F811
) -> None:
    (artifacts / "bad.json").write_text("{not json", encoding="utf-8")
    step = await _step(session, await _run(session), 1, pruned_dom_path="bad.json")

    response = await client.get(f"{RUN_STEPS}/{step.id}/pruned-dom")

    assert response.status_code == 500
    assert response.json()["error"]["code"] == "internal_error"
    assert "not json" not in response.text


async def test_pruned_dom_that_is_not_utf8_is_a_500_not_a_leak(
    client: httpx.AsyncClient,  # noqa: F811
    session: AsyncSession,
    artifacts: Path,  # noqa: F811
) -> None:
    (artifacts / "latin.json").write_bytes(b'{"lines": ["caf\xe9 secret-page-text"]}')
    step = await _step(session, await _run(session), 1, pruned_dom_path="latin.json")

    response = await client.get(f"{RUN_STEPS}/{step.id}/pruned-dom")

    assert response.status_code == 500
    assert response.json()["error"]["code"] == "internal_error"
    assert "secret-page-text" not in response.text
