"""One shared Chromium per worker process, one fresh BrowserContext per run.

Contexts never share cookies or storage. Sessions persist only through a per-credential
`storage_state` file, which is secret: its contents are never logged.
"""

import json
import logging
import os
import uuid
from pathlib import Path
from types import TracebackType
from typing import Any

from playwright.async_api import Browser, BrowserContext, Playwright, async_playwright

logger = logging.getLogger(__name__)

SESSIONS_SUBDIR = "sessions"
TRACE_FILENAME = "trace.zip"
STORAGE_STATE_KEYS = ("cookies", "origins")
PRIVATE_FILE_MODE = 0o600
# Required inside Docker; the container is the sandbox boundary.
CHROMIUM_ARGS = ["--no-sandbox"]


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

    def __init__(self, *, headless: bool = True) -> None:
        self._headless = headless
        self._playwright: Playwright | None = None
        self._browser: Browser | None = None

    async def start(self) -> None:
        self._playwright = await async_playwright().start()
        self._browser = await self._playwright.chromium.launch(
            headless=self._headless, args=CHROMIUM_ARGS
        )
        logger.info("browser started")

    async def new_context(self, storage_state: dict[str, Any] | None = None) -> BrowserContext:
        if self._browser is None:
            raise RuntimeError("BrowserPool.start() has not been called")
        # Passing None is the same as no storage_state: a clean context.
        return await self._browser.new_context(storage_state=storage_state)  # type: ignore[arg-type]

    async def close(self) -> None:
        try:
            if self._browser is not None:
                await self._browser.close()
        finally:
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
