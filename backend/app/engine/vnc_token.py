"""websockify token plugin: every noVNC connection must carry a ticket the backend accepts.

nginx already checks the ticket in front of noVNC, but the websockify ports sit on the Docker
network (and on the worker's loopback, where a page the automation visits could reach them). This
plugin makes websockify itself ask the backend, per connection, the same question nginx asks:
`GET /api/internal/vnc-auth` with the ticket. The backend re-reads the run, so a ticket for a run
that is no longer running or paused is refused here too.

It runs inside websockify's own interpreter (the system Python, not the app venv), so it uses the
standard library only. Any failure to get a clear yes is a no: the connection is refused.
"""

import logging
import urllib.error
import urllib.request
from dataclasses import dataclass

logger = logging.getLogger("vnc_token")

TICKET_HEADER = "X-Vnc-Ticket"
UPSTREAM_HEADER = "X-Vnc-Upstream"
AUTH_TIMEOUT_SECONDS = 3.0
HTTP_NO_CONTENT = 204
MODE_READ_WRITE = "rw"
MODE_VIEW_ONLY = "view"
SOURCE_SEPARATOR = "|"
TARGET_HOST = "127.0.0.1"


@dataclass(frozen=True)
class PluginConfig:
    auth_url: str
    mode: str
    listen_port: int
    vnc_port: int


def format_source(auth_url: str, mode: str, listen_port: int, vnc_port: int) -> str:
    return SOURCE_SEPARATOR.join([auth_url, mode, str(listen_port), str(vnc_port)])


def parse_source(source: str) -> PluginConfig:
    auth_url, mode, listen_port, vnc_port = source.split(SOURCE_SEPARATOR)
    if mode not in (MODE_READ_WRITE, MODE_VIEW_ONLY):
        raise ValueError(f"unknown mode {mode!r}")
    return PluginConfig(auth_url, mode, int(listen_port), int(vnc_port))


def upstream_port(upstream: str) -> int | None:
    _, _, port = upstream.rpartition(":")
    return int(port) if port.isdigit() else None


class LiveTicketPlugin:
    """`--token-plugin` class. websockify calls `lookup(token)`; None refuses the connection."""

    def __init__(self, source: str) -> None:
        self._config = parse_source(source)

    def lookup(self, token: str) -> tuple[str, int] | None:
        upstream = self._ask_backend(token)
        if upstream is None:
            return None
        if self._config.mode == MODE_READ_WRITE and (
            upstream_port(upstream) != self._config.listen_port
        ):
            # The backend names the port it would pick; the view-only one means no input.
            logger.warning("read-write connection refused: the ticket gives view-only")
            return None
        return TARGET_HOST, self._config.vnc_port

    def _ask_backend(self, token: str) -> str | None:
        request = urllib.request.Request(  # noqa: S310 - the URL comes from settings
            self._config.auth_url, headers={TICKET_HEADER: token}
        )
        try:
            with urllib.request.urlopen(request, timeout=AUTH_TIMEOUT_SECONDS) as response:  # noqa: S310
                if response.status != HTTP_NO_CONTENT:
                    return None
                upstream: str | None = response.headers.get(UPSTREAM_HEADER)
                return upstream
        except urllib.error.HTTPError as exc:
            logger.warning("live ticket refused", extra={"status": exc.code})
        except (urllib.error.URLError, TimeoutError, OSError):
            logger.error("live ticket check failed", exc_info=True)
        return None
