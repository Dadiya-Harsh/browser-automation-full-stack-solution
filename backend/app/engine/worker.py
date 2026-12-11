"""Worker entrypoint. For now it only proves the process runs; Phase 4 adds the run loop."""

import asyncio
import logging
import signal

from app.config import get_settings
from app.core.logging import configure_logging

logger = logging.getLogger(__name__)

HEARTBEAT_INTERVAL_SECONDS = 10


async def run(stop: asyncio.Event) -> None:
    while not stop.is_set():
        logger.info("worker heartbeat")
        try:
            await asyncio.wait_for(stop.wait(), timeout=HEARTBEAT_INTERVAL_SECONDS)
        except TimeoutError:
            continue
    logger.info("worker stopped")


async def main() -> None:
    configure_logging(get_settings().log_level)
    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        loop.add_signal_handler(sig, stop.set)
    await run(stop)


if __name__ == "__main__":
    asyncio.run(main())
