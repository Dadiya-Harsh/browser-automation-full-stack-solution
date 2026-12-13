"""One shared Chromium per worker process, one fresh BrowserContext per run.

Contexts never share cookies or storage. Sessions persist only through a per-credential
`storage_state` file, which is secret: its contents are never logged.
"""

import base64
import json
import logging
import os
import uuid
from pathlib import Path
from types import TracebackType
from typing import Any

from playwright.async_api import Browser, BrowserContext, Playwright, async_playwright

from app.config import Settings, get_settings
from app.engine import display

logger = logging.getLogger(__name__)

SESSIONS_SUBDIR = "sessions"
TRACE_FILENAME = "trace.zip"
STORAGE_STATE_KEYS = ("cookies", "origins")
PRIVATE_FILE_MODE = 0o600
# Required inside Docker; the container is the sandbox boundary.
CHROMIUM_ARGS = ["--no-sandbox"]
# Chromium skips the proxy settings for loopback unless told otherwise; the PAC below needs to see
# every request to block the live-view ports.
PROXY_BYPASS_NOTHING = "--proxy-bypass-list=<-loopback>"
PAC_MIME = "application/x-ns-proxy-autoconfig"
# A proxy that refuses connections: a PAC verdict that fails the request without a direct fallback.
DEAD_PROXY = "PROXY 127.0.0.1:1"


def blocked_port_pac(ports: list[int]) -> str:
    """A proxy auto-config script that sends requests to `ports` (on any host) nowhere."""
    checks = " || ".join(f'port == "{port}"' for port in ports)
    return (
        "function FindProxyForURL(url, host) {"
        r" var m = url.match(/^[a-z]+:\/\/[^\/?#]*:(\d+)(?:[\/?#]|$)/i);"
        " var port = m ? m[1] : '';"
        f' if ({checks}) return "{DEAD_PROXY}";'
        ' return "DIRECT"; }'
    )


def chromium_args(settings: Settings) -> list[str]:
    """Launch flags for every Chromium of this worker.

    The browser opens pages from the web, so it must not be able to reach the noVNC servers or the
    raw VNC servers that share its container (they accept input on the display it draws on).
    """
    pac = blocked_port_pac(
        [settings.novnc_port, settings.novnc_view_port, display.VNC_PORT, display.VNC_VIEW_PORT]
    )
    pac_url = f"data:{PAC_MIME};base64,{base64.b64encode(pac.encode()).decode()}"
    return [*CHROMIUM_ARGS, f"--proxy-pac-url={pac_url}", PROXY_BYPASS_NOTHING]


def window_args(settings: Settings) -> list[str]:
    """Size the headed window to the virtual screen, so nothing is cut off in the live view."""
    return [
        f"--window-size={settings.display_width},{settings.display_height}",
        "--window-position=0,0",
    ]


def session_path(artifacts_dir: Path, credential_id: uuid.UUID) -> Path:
    return artifacts_dir / SESSIONS_SUBDIR / f"{credential_id}.json"


def trace_path(artifacts_dir: Path, run_id: uuid.UUID) -> Path:
    return artifacts_dir / str(run_id) / TRACE_FILENAME


def load_storage_state(path: Path) -> dict[str, Any] | None:
    """Return the saved state, or None when it is missing or not a usable storage_state file."""
    try:
        raw = path.read_text(encoding="utf-8")
    except FileNotFoundError:
        return None
    try:
        state = json.loads(raw)
    except json.JSONDecodeError:
        logger.warning("ignoring unreadable storage state", extra={"path": str(path)})
        return None
    if not isinstance(state, dict) or not all(key in state for key in STORAGE_STATE_KEYS):
        logger.warning("ignoring malformed storage state", extra={"path": str(path)})
        return None
    return state


def write_storage_state(path: Path, state: dict[str, Any]) -> None:
    """Write atomically and owner-only so a concurrent run never reads a half-written file."""
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(f".{uuid.uuid4().hex}.tmp")
    fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, PRIVATE_FILE_MODE)
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        json.dump(state, handle)
    temp.replace(path)


def delete_session_file(artifacts_dir: Path, credential_id: uuid.UUID) -> None:
    """Remove a credential's saved session. A missing file is fine; any other error is raised.

    The path is built from the credential id under the artifacts dir, never from stored text.
    """
    session_path(artifacts_dir, credential_id).unlink(missing_ok=True)


class BrowserPool:
    """Owns the Playwright driver and the single Browser of this worker process."""

    def __init__(self, *, headless: bool = True, settings: Settings | None = None) -> None:
        self._headless = headless
        self._settings = settings
        self._headed_browser_instance: Browser | None = None
        self._playwright: Playwright | None = None
        self._browser: Browser | None = None

    async def _headed_browser(self) -> Browser:
        """Chromium drawing on the Xvfb display, launched on the first headed run."""
        if self._playwright is None:
            raise RuntimeError("BrowserPool.start() has not been called")
        if self._headed_browser_instance is None:
            settings = self._settings or get_settings()
            # Playwright replaces the environment when `env` is given, so keep the rest of it.
            env: dict[str, str | float | bool] = {**os.environ, "DISPLAY": settings.display}
            self._headed_browser_instance = await self._playwright.chromium.launch(
                headless=False,
                args=[*chromium_args(settings), *window_args(settings)],
                env=env,
            )
            logger.info("headed browser started", extra={"display": settings.display})
        return self._headed_browser_instance

    async def start(self) -> None:
        self._playwright = await async_playwright().start()
        settings = self._settings or get_settings()
        self._browser = await self._playwright.chromium.launch(
            headless=self._headless, args=chromium_args(settings)
        )
        logger.info("browser started")

    async def new_context(
        self, storage_state: dict[str, Any] | None = None, *, headed: bool = False
    ) -> BrowserContext:
        if self._browser is None:
            raise RuntimeError("BrowserPool.start() has not been called")
        if headed:
            browser = await self._headed_browser()
            # No fixed viewport: the page fills the window, so the live view shows all of it.
            return await browser.new_context(
                storage_state=storage_state,  # type: ignore[arg-type]
                no_viewport=True,
            )
        # Passing None is the same as no storage_state: a clean context.
        return await self._browser.new_context(storage_state=storage_state)  # type: ignore[arg-type]

    async def close(self) -> None:
        try:
            if self._headed_browser_instance is not None:
                await self._headed_browser_instance.close()
            if self._browser is not None:
                await self._browser.close()
        finally:
            self._headed_browser_instance = None
            self._browser = None
            if self._playwright is not None:
                await self._playwright.stop()
                self._playwright = None
        logger.info("browser closed")

    async def __aenter__(self) -> "BrowserPool":
        await self.start()
        return self

    async def __aexit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        traceback: TracebackType | None,
    ) -> None:
        await self.close()
