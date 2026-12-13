import asyncio
from collections.abc import Sequence
from pathlib import Path

import pytest

from app.config import Settings, get_settings
from app.engine import display
from app.engine.display import DisplayManager


class FakeProcess:
    def __init__(self, argv: Sequence[str], log: list[str]) -> None:
        self.argv = list(argv)
        self.returncode: int | None = None
        self._log = log

    def terminate(self) -> None:
        self._log.append(f"terminate {self.argv[0]}")
        self.returncode = 0

    def kill(self) -> None:
        self.returncode = -9

    async def wait(self) -> int:
        return self.returncode or 0


class FakeRunner:
    def __init__(self) -> None:
        self.log: list[str] = []
        self.spawned: list[FakeProcess] = []
        self.fail_on: str | None = None

    async def spawn(self, argv: Sequence[str]) -> FakeProcess:
        if argv[0] == self.fail_on:
            raise OSError(f"{argv[0]} missing")
        process = FakeProcess(argv, self.log)
        self.spawned.append(process)
        return process


LISTEN_HOST = "172.20.0.9"


@pytest.fixture
def settings() -> Settings:
    return get_settings().model_copy(
        update={"display": ":99", "novnc_port": 6080, "novnc_view_port": 6081}
    )


def _manager(settings: Settings, runner: FakeRunner, tmp_path: Path) -> DisplayManager:
    return DisplayManager(
        settings, runner, is_ready=lambda _: True, x_dir=tmp_path, listen_host=lambda: LISTEN_HOST
    )


async def test_start_runs_xvfb_then_two_vnc_servers_and_two_novnc_servers(
    settings: Settings, tmp_path: Path
) -> None:
    runner = FakeRunner()

    await _manager(settings, runner, tmp_path).start()

    commands = [p.argv for p in runner.spawned]
    assert commands[0][:2] == ["Xvfb", ":99"]
    assert [display.process_name(c) for c in commands[1:]] == [
        "x11vnc",
        "x11vnc",
        "vnc_websockify",
        "vnc_websockify",
    ]
    read_write, view_only = commands[1], commands[2]
    assert "-viewonly" not in read_write
    assert "-viewonly" in view_only
    assert "-localhost" in read_write and "-localhost" in view_only


async def test_each_novnc_server_reaches_its_own_vnc_server(
    settings: Settings, tmp_path: Path
) -> None:
    runner = FakeRunner()

    await _manager(settings, runner, tmp_path).start()

    rw_web, view_web = runner.spawned[3].argv, runner.spawned[4].argv
    assert rw_web[-1] == f"{LISTEN_HOST}:6080"
    assert view_web[-1] == f"{LISTEN_HOST}:6081"
    assert rw_web[rw_web.index("--token-source") + 1].endswith(f"|rw|6080|{display.VNC_PORT}")
    assert view_web[view_web.index("--token-source") + 1].endswith(
        f"|view|6081|{display.VNC_VIEW_PORT}"
    )


async def test_every_novnc_server_checks_tickets_and_none_listens_on_loopback(
    settings: Settings, tmp_path: Path
) -> None:
    runner = FakeRunner()

    await _manager(settings, runner, tmp_path).start()

    for web in (runner.spawned[3].argv, runner.spawned[4].argv):
        assert web[web.index("--token-plugin") + 1] == display.TOKEN_PLUGIN
        assert not web[-1].startswith("127.")
        assert not web[-1].startswith("0.0.0.0")


async def test_restart_read_write_replaces_only_the_read_write_x11vnc(
    settings: Settings, tmp_path: Path
) -> None:
    runner = FakeRunner()
    manager = _manager(settings, runner, tmp_path)
    await manager.start()
    old = runner.spawned[1]
    started = len(runner.spawned)

    await manager.restart_read_write()

    assert old.returncode == 0
    assert len(runner.spawned) == started + 1
    fresh = runner.spawned[-1]
    assert fresh.argv[:2] == ["x11vnc", "-display"]
    assert str(display.VNC_PORT) in fresh.argv and "-viewonly" not in fresh.argv
    assert all(p.returncode is None for p in runner.spawned if p is not old)
    assert manager.dead_processes() == []


async def test_a_read_write_restart_in_progress_is_not_reported_as_a_dead_process(
    settings: Settings, tmp_path: Path
) -> None:
    runner = FakeRunner()
    manager = _manager(settings, runner, tmp_path)
    await manager.start()
    seen: list[list[display.DeadProcess]] = []
    original_spawn = runner.spawn

    async def spying_spawn(argv: Sequence[str]) -> FakeProcess:
        seen.append(manager.dead_processes())  # the old process is already terminated here
        return await original_spawn(argv)

    runner.spawn = spying_spawn  # type: ignore[method-assign]

    await manager.restart_read_write()

    assert seen == [[]]


async def test_the_gate_closes_read_write_connections_through_its_callback() -> None:
    calls: list[str] = []

    async def close() -> None:
        calls.append("closed")

    lease = display.DisplayLease(display.DisplayGate(close))

    await lease.close_read_write()
    await display.DisplayLease(display.DisplayGate()).close_read_write()  # no callback: a no-op

    assert calls == ["closed"]


async def test_stop_terminates_in_reverse_order(settings: Settings, tmp_path: Path) -> None:
    runner = FakeRunner()
    manager = _manager(settings, runner, tmp_path)
    await manager.start()

    await manager.stop()

    assert runner.log == [
        f"terminate {display.SYSTEM_PYTHON}",
        f"terminate {display.SYSTEM_PYTHON}",
        "terminate x11vnc",
        "terminate x11vnc",
        "terminate Xvfb",
    ]


async def test_a_failed_start_stops_what_already_ran(settings: Settings, tmp_path: Path) -> None:
    runner = FakeRunner()
    runner.fail_on = display.SYSTEM_PYTHON

    with pytest.raises(OSError, match="python3"):
        await _manager(settings, runner, tmp_path).start()

    assert "terminate Xvfb" in runner.log


async def test_start_removes_a_stale_lock_file(settings: Settings, tmp_path: Path) -> None:
    lock = tmp_path / ".X99-lock"
    lock.write_text("123")

    await _manager(settings, FakeRunner(), tmp_path).start()

    assert not lock.exists()


async def test_start_fails_loudly_when_the_display_never_comes_up(
    settings: Settings, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(display, "DISPLAY_READY_TIMEOUT_SECONDS", 0.05)
    runner = FakeRunner()
    manager = DisplayManager(settings, runner, is_ready=lambda _: False, x_dir=tmp_path)

    with pytest.raises(RuntimeError, match="did not come up"):
        await manager.start()

    assert [p.argv[0] for p in runner.spawned] == ["Xvfb"]


def test_display_number_accepts_screen_suffix() -> None:
    assert display.display_number(":99.0") == "99"


def test_xvfb_screen_follows_the_settings(settings: Settings) -> None:
    custom = settings.model_copy(update={"display_width": 1024, "display_height": 768})

    assert "1024x768x24" in display.xvfb_command(custom)


async def test_dead_processes_names_the_ones_that_exited(
    settings: Settings, tmp_path: Path
) -> None:
    runner = FakeRunner()
    manager = _manager(settings, runner, tmp_path)
    await manager.start()
    assert manager.dead_processes() == []

    runner.spawned[2].returncode = 1

    assert manager.dead_processes() == [display.DeadProcess(2, "x11vnc", 1)]


async def test_the_gate_lets_one_holder_in_and_the_next_wait_until_release() -> None:
    gate = display.DisplayGate()
    first, second = display.DisplayLease(gate), display.DisplayLease(gate)

    async def never() -> str | None:
        return None

    assert await first.acquire(never, 0.01) is None
    waiter = asyncio.create_task(second.acquire(never, 0.01))
    await asyncio.sleep(0.05)
    assert not waiter.done()

    first.release()
    first.release()

    assert await asyncio.wait_for(waiter, 1) is None
    assert second.held


async def test_a_waiter_gives_up_with_the_interrupt_reason_and_holds_nothing() -> None:
    gate = display.DisplayGate()
    holder, waiter = display.DisplayLease(gate), display.DisplayLease(gate)

    async def never() -> str | None:
        return None

    async def cancelled() -> str | None:
        return "cancelled_by_user"

    await holder.acquire(never, 0.01)

    assert await waiter.acquire(cancelled, 0.01) == "cancelled_by_user"
    assert not waiter.held
    holder.release()
    assert not gate.is_held()


async def test_a_failed_gate_refuses_every_acquire() -> None:
    gate = display.DisplayGate()
    gate.mark_failed("xvfb died")

    async def never() -> str | None:
        return None

    assert await display.DisplayLease(gate).acquire(never, 0.01) == (
        display.REASON_DISPLAY_UNAVAILABLE
    )
