"""Real Chromium (the one in the image) against a throwaway local HTTP server."""

import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest
from playwright.async_api import Error as PlaywrightError

from app.config import get_settings
from app.engine.browser import (
    BrowserPool,
    blocked_port_pac,
    load_storage_state,
    write_storage_state,
)
from app.engine.display import container_address

pytestmark = pytest.mark.browser

COOKIE_NAME = "sid"


class _Handler(BaseHTTPRequestHandler):
    def do_GET(self) -> None:
        self.send_response(200)
        self.send_header("Set-Cookie", f"{COOKIE_NAME}=secret-value; Path=/")
        self.send_header("Content-Type", "text/html")
        self.end_headers()
        self.wfile.write(b"<html><body>ok</body></html>")

    def log_message(self, format: str, *args: object) -> None:
        return None


@pytest.fixture
def server_url() -> Iterator[str]:
    server = HTTPServer(("127.0.0.1", 0), _Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_port}/"
    finally:
        server.shutdown()
        server.server_close()


async def test_two_simultaneous_contexts_do_not_share_cookies(server_url: str) -> None:
    async with BrowserPool() as pool:
        first = await pool.new_context()
        second = await pool.new_context()
        try:
            page = await first.new_page()
            await page.goto(server_url)

            assert [c["name"] for c in await first.cookies()] == [COOKIE_NAME]
            assert await second.cookies() == []
        finally:
            await first.close()
            await second.close()


async def test_saved_storage_state_restores_the_session_in_a_new_context(
    server_url: str, tmp_path: Path
) -> None:
    state_file = tmp_path / "sessions" / "credential.json"
    async with BrowserPool() as pool:
        context = await pool.new_context()
        page = await context.new_page()
        await page.goto(server_url)
        write_storage_state(state_file, dict(await context.storage_state()))
        await context.close()

        restored = await pool.new_context(load_storage_state(state_file))
        try:
            assert [c["name"] for c in await restored.cookies()] == [COOKIE_NAME]
        finally:
            await restored.close()

    assert state_file.stat().st_mode & 0o077 == 0


async def test_chromium_cannot_reach_the_live_view_ports_but_reaches_other_ports() -> None:
    # The loopback is never proxied, so the check uses the container's own address, which is where
    # websockify listens in the worker.
    address = container_address()
    blocked, other = _serve_on_all_interfaces(), _serve_on_all_interfaces()
    settings = get_settings().model_copy(update={"novnc_port": blocked.server_port})
    try:
        async with BrowserPool(settings=settings) as pool:
            context = await pool.new_context()
            try:
                page = await context.new_page()
                reached = await page.goto(f"http://{address}:{other.server_port}/")
                assert reached is not None and reached.ok
                with pytest.raises(PlaywrightError):
                    await page.goto(f"http://{address}:{blocked.server_port}/")
            finally:
                await context.close()
    finally:
        for server in (blocked, other):
            server.shutdown()
            server.server_close()


def _serve_on_all_interfaces() -> HTTPServer:
    server = HTTPServer(("0.0.0.0", 0), _Handler)  # noqa: S104 - reached through the container address
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def test_the_pac_names_every_blocked_port() -> None:
    pac = blocked_port_pac([6080, 6081, 5900])

    assert 'port == "6080" || port == "6081" || port == "5900"' in pac
    assert pac.endswith('return "DIRECT"; }')
