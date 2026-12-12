"""The worker's virtual screen: Xvfb, two x11vnc servers on it and noVNC in front of each.

One x11vnc is read-write and one is `-viewonly`, so a view-only ticket cannot type even if the
client is modified: nginx picks which noVNC to reach (see `services/takeover.py`). x11vnc listens
on localhost only; the noVNC ports are reachable on the Docker network but never published.
"""

import asyncio
import logging
import time
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

from app.config import Settings

logger = logging.getLogger(__name__)

VNC_PORT = 5900
VNC_VIEW_PORT = 5901
COLOR_DEPTH = 24
NOVNC_WEB_ROOT = "/usr/share/novnc"
X_TMP_DIR = Path("/tmp")  # noqa: S108 - where X servers keep their lock files and sockets
DISPLAY_READY_TIMEOUT_SECONDS = 10.0
DISPLAY_POLL_SECONDS = 0.1
TERMINATE_GRACE_SECONDS = 5.0
REASON_DISPLAY_UNAVAILABLE = "display_unavailable"


class ManagedProcess(Protocol):
    @property
    def returncode(self) -> int | None: ...

    def terminate(self) -> None: ...

    def kill(self) -> None: ...

    async def wait(self) -> int: ...


class ProcessRunner(Protocol):
    async def spawn(self, argv: Sequence[str]) -> ManagedProcess: ...


class SubprocessRunner:
    async def spawn(self, argv: Sequence[str]) -> ManagedProcess:
        return await asyncio.create_subprocess_exec(
            *argv,
            stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.DEVNULL,
            stderr=asyncio.subprocess.DEVNULL,
        )


def display_number(display: str) -> str:
    """`:99` or `:99.0` -> `99`."""
    return display.lstrip(":").split(".")[0]


def xvfb_command(settings: Settings) -> list[str]:
    screen = f"{settings.display_width}x{settings.display_height}x{COLOR_DEPTH}"
    return ["Xvfb", settings.display, "-screen", "0", screen, "-nolisten", "tcp"]


def x11vnc_command(settings: Settings, *, port: int, view_only: bool) -> list[str]:
    command = [
        "x11vnc",
        "-display",
        settings.display,
        "-rfbport",
        str(port),
        "-localhost",
        "-forever",
        "-shared",
        "-nopw",
        "-noxdamage",
        "-quiet",
    ]
    return [*command, "-viewonly"] if view_only else command


def websockify_command(*, listen_port: int, vnc_port: int) -> list[str]:
    return ["websockify", "--web", NOVNC_WEB_ROOT, str(listen_port), f"127.0.0.1:{vnc_port}"]


def display_is_ready(display: str, root: Path = X_TMP_DIR) -> bool:
    return (root / ".X11-unix" / f"X{display_number(display)}").exists()


@dataclass(frozen=True)
class DeadProcess:
    index: int
    name: str
    returncode: int


class DisplayGate:
    """One headed browser draws on the one virtual screen, so only one run may use it at a time.

    A run holds the gate from the moment it needs the display until its context is closed. When a
    display process dies the gate is marked failed and nobody can acquire it any more.
    """

    def __init__(self) -> None:
        self._lock = asyncio.Lock()
        self.failure: str | None = None

    def mark_failed(self, reason: str) -> None:
        self.failure = reason

    async def acquire(
        self, interrupted: Callable[[], Awaitable[str | None]], poll_seconds: float
    ) -> str | None:
        """Wait for the display. Returns None once held, or the reason the wait was given up:
        the display failed, or `interrupted()` (cancel, shutdown, time limit) gave one."""
        while True:
            if self.failure is not None:
                return REASON_DISPLAY_UNAVAILABLE
            if (reason := await interrupted()) is not None:
                return reason
            try:
                await asyncio.wait_for(self._lock.acquire(), poll_seconds)
            except TimeoutError:
                continue
            return None

    def release(self) -> None:
        self._lock.release()

    def is_held(self) -> bool:
        return self._lock.locked()


class DisplayLease:
    """One run's hold on the gate. Release is idempotent, so a `finally` can always call it."""

    def __init__(self, gate: DisplayGate) -> None:
        self._gate = gate
        self.held = False

    async def acquire(
        self, interrupted: Callable[[], Awaitable[str | None]], poll_seconds: float
    ) -> str | None:
        if self.held:
            return None
        reason = await self._gate.acquire(interrupted, poll_seconds)
        self.held = reason is None
        return reason

    def release(self) -> None:
        if self.held:
            self.held = False
            self._gate.release()


class DisplayManager:
    """Starts and stops the display stack. Processes are stopped in reverse order."""

    def __init__(
        self,
        settings: Settings,
        runner: ProcessRunner | None = None,
        *,
        is_ready: Callable[[str], bool] = display_is_ready,
        x_dir: Path = X_TMP_DIR,
    ) -> None:
        self._settings = settings
        self._runner = runner or SubprocessRunner()
        self._is_ready = is_ready
        self._x_dir = x_dir
        self._processes: list[ManagedProcess] = []
        self._names: list[str] = []

    def _commands(self) -> list[list[str]]:
        s = self._settings
        return [
            x11vnc_command(s, port=VNC_PORT, view_only=False),
            x11vnc_command(s, port=VNC_VIEW_PORT, view_only=True),
            websockify_command(listen_port=s.novnc_port, vnc_port=VNC_PORT),
            websockify_command(listen_port=s.novnc_view_port, vnc_port=VNC_VIEW_PORT),
        ]

    def _remove_stale_files(self) -> None:
        """A restarted container keeps /tmp, and Xvfb refuses to start over an old lock."""
        number = display_number(self._settings.display)
        (self._x_dir / f".X{number}-lock").unlink(missing_ok=True)
        (self._x_dir / ".X11-unix" / f"X{number}").unlink(missing_ok=True)

    async def _wait_until_ready(self) -> None:
        deadline = time.monotonic() + DISPLAY_READY_TIMEOUT_SECONDS
        while not self._is_ready(self._settings.display):
            if time.monotonic() >= deadline:
                raise RuntimeError(f"display {self._settings.display} did not come up")
            await asyncio.sleep(DISPLAY_POLL_SECONDS)

    async def _spawn(self, command: list[str]) -> None:
        self._processes.append(await self._runner.spawn(command))
        self._names.append(command[0])

    async def start(self) -> None:
        self._remove_stale_files()
        try:
            await self._spawn(xvfb_command(self._settings))
            await self._wait_until_ready()
            for command in self._commands():
                await self._spawn(command)
        except BaseException:
            await self.stop()
            raise
        logger.info("display started", extra={"display": self._settings.display})

    async def stop(self) -> None:
        while self._processes:
            self._names.pop()
            await _terminate(self._processes.pop())

    def dead_processes(self) -> list[DeadProcess]:
        """Processes that exited while the display should be up (nothing here restarts them)."""
        return [
            DeadProcess(index, name, process.returncode)
            for index, (name, process) in enumerate(zip(self._names, self._processes, strict=True))
            if process.returncode is not None
        ]


async def _terminate(process: ManagedProcess) -> None:
    if process.returncode is not None:
        return
    process.terminate()
    try:
        await asyncio.wait_for(process.wait(), TERMINATE_GRACE_SECONDS)
    except TimeoutError:
        logger.warning("display process ignored terminate, killing it")
        process.kill()
        await process.wait()
