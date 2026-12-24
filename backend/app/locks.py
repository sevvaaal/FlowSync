"""Slot lock (sequence 1). Same contract as Redis SET key NX EX 180, kept in
memory because the demo runs as one process."""

import threading
import time
from contextlib import contextmanager

from .errors import ApiError


class SlotLocks:
    def __init__(self, ttl_seconds: float = 180, wait_seconds: float = 5):
        self.ttl = ttl_seconds
        self.wait = wait_seconds
        self._held: dict[str, tuple[object, float]] = {}
        self._changed = threading.Condition()

    def _acquire(self, key: str, owner: object) -> bool:
        deadline = time.monotonic() + self.wait
        with self._changed:
            while True:
                now = time.monotonic()
                holder = self._held.get(key)
                if holder is None or holder[1] <= now:
                    self._held[key] = (owner, now + self.ttl)
                    return True
                if now >= deadline:
                    return False
                self._changed.wait(min(deadline, holder[1]) - now)

    def _release(self, key: str, owner: object) -> None:
        with self._changed:
            if self._held.get(key, (None, 0))[0] is owner:
                del self._held[key]
                self._changed.notify_all()

    @contextmanager
    def hold(self, slot_id: str):
        key, owner = f"lock:slot:{slot_id}", object()
        if not self._acquire(key, owner):
            raise ApiError(409, "SLOT_BUSY", "Someone else is booking this slot. Try again in a moment.")
        try:
            yield
        finally:
            self._release(key, owner)
