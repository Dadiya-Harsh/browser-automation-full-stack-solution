"""In-process sliding-window limiter. State is per process, so it resets on restart."""

import time
from collections import deque
from collections.abc import Callable


class SlidingWindowLimiter:
    def __init__(
        self,
        limit: int,
        window_seconds: float,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._limit = limit
        self._window = window_seconds
        self._clock = clock
        self._events: dict[str, deque[float]] = {}

    def _prune(self, key: str) -> deque[float]:
        events = self._events.get(key, deque())
        cutoff = self._clock() - self._window
        while events and events[0] <= cutoff:
            events.popleft()
        if events:
            self._events[key] = events
        else:
            self._events.pop(key, None)
        return events

    def retry_after(self, key: str) -> int | None:
        """Seconds until `key` may try again, or None when it is under the limit."""
        events = self._prune(key)
        if len(events) < self._limit:
            return None
        return max(1, int(events[0] + self._window - self._clock()) + 1)

    def record(self, key: str) -> None:
        self._prune(key)
        self._events.setdefault(key, deque()).append(self._clock())

    def reset(self, key: str) -> None:
        self._events.pop(key, None)
