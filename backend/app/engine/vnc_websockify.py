"""Starts websockify with the live-ticket token plugin (`vnc_token.LiveTicketPlugin`).

Run as a script by the system Python (`python3 vnc_websockify.py ...`), so this folder is on
`sys.path` and the plugin module is found by its bare name. websockify's own entry point cannot
be used because it puts only /usr/bin on the path.
"""

import sys

from websockify.websocketproxy import websockify_init  # type: ignore[import-not-found]

if __name__ == "__main__":
    sys.argv[0] = "websockify"
    websockify_init()
