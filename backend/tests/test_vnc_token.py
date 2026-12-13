import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from app.engine import vnc_token
from app.engine.vnc_token import LiveTicketPlugin

GOOD_TICKET = "lv_good.sig"
RW_PORT, VIEW_PORT = 6080, 6081
RFB_RW, RFB_VIEW = 5900, 5901


class _Backend(BaseHTTPRequestHandler):
    """Stands in for GET /api/internal/vnc-auth: the ticket picks the answer."""

    upstream = f"worker:{RW_PORT}"

    def do_GET(self) -> None:
        if self.headers.get(vnc_token.TICKET_HEADER) != GOOD_TICKET:
            self.send_response(401)
            self.end_headers()
            return
        self.send_response(204)
        self.send_header(vnc_token.UPSTREAM_HEADER, type(self).upstream)
        self.end_headers()

    def log_message(self, format: str, *args: object) -> None:
        return None


@pytest.fixture
def auth_url() -> Iterator[str]:
    _Backend.upstream = f"worker:{RW_PORT}"
    server = HTTPServer(("127.0.0.1", 0), _Backend)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        yield f"http://127.0.0.1:{server.server_port}/api/internal/vnc-auth"
    finally:
        server.shutdown()
        server.server_close()


def _plugin(url: str, mode: str) -> LiveTicketPlugin:
    port, vnc = (RW_PORT, RFB_RW) if mode == vnc_token.MODE_READ_WRITE else (VIEW_PORT, RFB_VIEW)
    return LiveTicketPlugin(vnc_token.format_source(url, mode, port, vnc))


def test_source_round_trips() -> None:
    source = vnc_token.format_source("http://backend:8000/x", "rw", 6080, 5900)

    assert vnc_token.parse_source(source) == vnc_token.PluginConfig(
        "http://backend:8000/x", "rw", 6080, 5900
    )


def test_an_unknown_mode_is_rejected() -> None:
    with pytest.raises(ValueError, match="unknown mode"):
        vnc_token.parse_source("http://x|admin|1|2")


def test_a_valid_ticket_reaches_the_vnc_server_on_loopback(auth_url: str) -> None:
    assert _plugin(auth_url, vnc_token.MODE_READ_WRITE).lookup(GOOD_TICKET) == ("127.0.0.1", RFB_RW)


@pytest.mark.parametrize("token", ["", "lv_forged.sig", "lv_good.sig2"])
def test_a_ticket_the_backend_refuses_is_refused(auth_url: str, token: str) -> None:
    assert _plugin(auth_url, vnc_token.MODE_VIEW_ONLY).lookup(token) is None


def test_the_read_write_server_refuses_a_ticket_that_only_grants_view(auth_url: str) -> None:
    _Backend.upstream = f"worker:{VIEW_PORT}"

    assert _plugin(auth_url, vnc_token.MODE_READ_WRITE).lookup(GOOD_TICKET) is None


def test_the_view_only_server_accepts_any_valid_ticket(auth_url: str) -> None:
    assert _plugin(auth_url, vnc_token.MODE_VIEW_ONLY).lookup(GOOD_TICKET) == (
        "127.0.0.1",
        RFB_VIEW,
    )


def test_an_unreachable_backend_means_no() -> None:
    plugin = _plugin("http://127.0.0.1:1/api/internal/vnc-auth", vnc_token.MODE_VIEW_ONLY)

    assert plugin.lookup(GOOD_TICKET) is None
