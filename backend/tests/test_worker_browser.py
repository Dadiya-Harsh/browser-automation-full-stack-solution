"""Real Chromium (the one in the image) against a throwaway local HTTP server."""

import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest

from app.engine.browser import BrowserPool, load_storage_state, write_storage_state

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
