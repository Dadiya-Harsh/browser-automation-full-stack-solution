import asyncio

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.engine.queue import (
    WORKER_STOPPED,
    claim_next_run,
    recover_stale_runs,
    upsert_heartbeat,
)
from app.models import Run, WorkerHeartbeat
from app.models.enums import RunStatus
from tests.worker_helpers import add_heartbeat, add_run

Factory = async_sessionmaker[AsyncSession]
STALE_AFTER = 30.0
CLAIMERS = 8


async def test_claim_marks_the_oldest_run_running_with_worker_and_start_time(
    session_factory: Factory,
) -> None:
    newer = await add_run(session_factory, queued_offset_seconds=0)
    older = await add_run(session_factory, queued_offset_seconds=-60)

    claimed = await claim_next_run(session_factory, "worker-a")

    assert claimed is not None
    assert claimed.id == older.id
    assert claimed.status == RunStatus.RUNNING
    assert claimed.worker_id == "worker-a"
    assert claimed.started_at is not None
    async with session_factory() as session:
        assert (await session.get(Run, newer.id)).status == RunStatus.QUEUED  # type: ignore[union-attr]


async def test_claim_returns_none_when_nothing_is_queued(session_factory: Factory) -> None:
    assert await claim_next_run(session_factory, "worker-a") is None


async def test_concurrent_claimers_never_take_the_same_run(session_factory: Factory) -> None:
    runs = [await add_run(session_factory) for _ in range(5)]

    results = await asyncio.gather(
        *(claim_next_run(session_factory, f"worker-{n}") for n in range(CLAIMERS))
    )

    claimed_ids = [run.id for run in results if run is not None]
    assert len(claimed_ids) == len(runs)
    assert set(claimed_ids) == {run.id for run in runs}


async def test_two_claimers_racing_for_one_run_produce_one_winner(
    session_factory: Factory,
) -> None:
    await add_run(session_factory)

    results = await asyncio.gather(*(claim_next_run(session_factory, f"w{n}") for n in range(2)))

    assert sum(run is not None for run in results) == 1


async def test_heartbeat_upsert_keeps_one_row_and_moves_the_timestamp(
    session_factory: Factory,
) -> None:
    await add_heartbeat(session_factory, "worker-a", age_seconds=100)
    await upsert_heartbeat(session_factory, "worker-a")
    await upsert_heartbeat(session_factory, "worker-b")

    async with session_factory() as session:
        rows = {
            row.worker_id: row for row in (await session.scalars(select(WorkerHeartbeat))).all()
        }
    assert set(rows) == {"worker-a", "worker-b"}
    assert rows["worker-a"].last_seen_at > rows["worker-a"].created_at


async def test_recovery_fails_runs_of_dead_workers_only(session_factory: Factory) -> None:
    await add_heartbeat(session_factory, "dead", age_seconds=STALE_AFTER * 4)
    await add_heartbeat(session_factory, "alive", age_seconds=1)
    orphan = await add_run(session_factory, status=RunStatus.RUNNING, worker_id="dead")
    unknown = await add_run(session_factory, status=RunStatus.RUNNING, worker_id="never-seen")
    paused = await add_run(session_factory, status=RunStatus.PAUSED, worker_id="dead")
    healthy = await add_run(session_factory, status=RunStatus.RUNNING, worker_id="alive")
    queued = await add_run(session_factory)

    recovered = await recover_stale_runs(session_factory, STALE_AFTER)

    assert set(recovered) == {orphan.id, unknown.id, paused.id}
    async with session_factory() as session:
        for run_id in recovered:
            row = await session.get(Run, run_id)
            assert row is not None
            assert row.status == RunStatus.FAILED
            assert row.error == WORKER_STOPPED
            assert row.finished_at is not None
        assert (await session.get(Run, healthy.id)).status == RunStatus.RUNNING  # type: ignore[union-attr]
        assert (await session.get(Run, queued.id)).status == RunStatus.QUEUED  # type: ignore[union-attr]
