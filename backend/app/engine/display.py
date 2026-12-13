"""The worker's virtual screen: Xvfb, two x11vnc servers on it and noVNC in front of each.

One x11vnc is read-write and one is `-viewonly`, so a view-only ticket cannot type even if the
client is modified: nginx picks which noVNC to reach (see `services/takeover.py`). x11vnc listens
on localhost only; the noVNC ports are reachable on the Docker network but never published, and
each websockify re-checks the live ticket with the backend on every connection (`vnc_token`).
"""

import asyncio
import logging
import socket
import time
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

from app.config import Settings
from app.engine import vnc_token

logger = logging.getLogger(__name__)

VNC_PORT = 5900
VNC_VIEW_PORT = 5901
COLOR_DEPTH = 24
NOVNC_WEB_ROOT = "/usr/share/novnc"
# websockify is a system package, so it is started by the system Python through this launcher.
SYSTEM_PYTHON = "/usr/bin/python3"
WEBSOCKIFY_LAUNCHER = Path(__file__).with_name("vnc_websockify.py")
TOKEN_PLUGIN = "vnc_token.LiveTicketPlugin"
# Positions in the start order below; the read-write x11vnc is the one restarted after a takeover.
READ_WRITE_VNC_INDEX = 1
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


def container_address() -> str:
    """The worker's address on the Docker network, where nginx reaches noVNC.

    websockify listens here and not on the loopback, so the worker's own Chromium (which opens
    pages from the web) has no loopback port to reach; the PAC in `browser.py` blocks this one.
    """
    address = socket.gethostbyname(socket.gethostname())
    if address.startswith("127."):
        raise RuntimeError(f"the container address resolved to loopback ({address})")
    return address


def websockify_command(
    settings: Settings, *, listen_host: str, listen_port: int, vnc_port: int, mode: str
) -> list[str]:
    """websockify checks the live ticket itself on every connection (see `vnc_token`)."""
    source = vnc_token.format_source(settings.novnc_auth_url, mode, listen_port, vnc_port)
    return [
        SYSTEM_PYTHON,
        str(WEBSOCKIFY_LAUNCHER),
        "--web",
        NOVNC_WEB_ROOT,
        "--token-plugin",
        TOKEN_PLUGIN,
        "--token-source",
        source,
        f"{listen_host}:{listen_port}",
    ]


def process_name(command: Sequence[str]) -> str:
    """A short name for logs: the program, or the launcher script for a Python-run one."""
    return Path(command[1]).stem if command[0] == SYSTEM_PYTHON else command[0]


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

    def __init__(self, close_read_write: Callable[[], Awaitable[None]] | None = None) -> None:
        self._lock = asyncio.Lock()
        self.failure: str | None = None
        self._close_read_write = close_read_write

    async def close_read_write(self) -> None:
        """Cut every read-write live-view connection (a takeover just ended)."""
        if self._close_read_write is not None:
            await self._close_read_write()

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

    async def close_read_write(self) -> None:
        await self._gate.close_read_write()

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
        listen_host: Callable[[], str] = container_address,
    ) -> None:
        self._settings = settings
        self._runner = runner or SubprocessRunner()
        self._is_ready = is_ready
        self._x_dir = x_dir
        self._listen_host = listen_host
        self._processes: list[ManagedProcess] = []
        self._names: list[str] = []
        self._restarting: set[int] = set()

    def _commands(self) -> list[list[str]]:
        s = self._settings
        host = self._listen_host()
        return [
            x11vnc_command(s, port=VNC_PORT, view_only=False),
            x11vnc_command(s, port=VNC_VIEW_PORT, view_only=True),
            websockify_command(
                s,
                listen_host=host,
                listen_port=s.novnc_port,
                vnc_port=VNC_PORT,
                mode=vnc_token.MODE_READ_WRITE,
            ),
            websockify_command(
                s,
                listen_host=host,
                listen_port=s.novnc_view_port,
                vnc_port=VNC_VIEW_PORT,
                mode=vnc_token.MODE_VIEW_ONLY,
            ),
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
        self._names.append(process_name(command))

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

    async def restart_read_write(self) -> None:
        """Drop every read-write VNC client by restarting the read-write x11vnc.

        Called when a takeover ends: the websocket in front of it closes with the VNC connection,
        so a client that kept its socket open cannot keep typing. A reconnect asks the backend
        again and, with no takeover active, is sent to the view-only server.
        """
        index = READ_WRITE_VNC_INDEX
        command = x11vnc_command(self._settings, port=VNC_PORT, view_only=False)
        self._restarting.add(index)
        try:
            await _terminate(self._processes[index])
            self._processes[index] = await self._runner.spawn(command)
        finally:
            self._restarting.discard(index)
        logger.info("read-write display connections closed")

    def dead_processes(self) -> list[DeadProcess]:
        """Processes that exited while the display should be up (nothing here restarts them)."""
        return [
            DeadProcess(index, name, process.returncode)
            for index, (name, process) in enumerate(zip(self._names, self._processes, strict=True))
            if process.returncode is not None and index not in self._restarting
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
