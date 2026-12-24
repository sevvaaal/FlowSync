"""Simulated guest phones. A phone knows where it is; FlowSync only receives
one position at a time, uses it for one calculation and keeps nothing."""

from datetime import datetime, timedelta

from .geometry import Point, point_along
from .routing import VENUE_BUFFER_MIN, DemoConditions, Route


class Phone:
    def __init__(self, adapter: DemoConditions, start: Point, dest: Point, mode: str):
        self.adapter, self.start, self.dest, self.mode = adapter, start, dest, mode
        self.progress = 0.0
        self.last_move: datetime | None = None
        self.parked_at: datetime | None = None

    @property
    def departed(self) -> bool:
        return self.last_move is not None

    def depart(self, now: datetime):
        self.last_move = self.last_move or now

    def route(self) -> Route:
        """The whole trip, from the start point to the restaurant."""
        return self.adapter.true_route(self.start, self.dest, self.mode)

    def position(self) -> Point:
        return point_along(self.route().path, self.progress)

    def move(self, now: datetime):
        if not self.departed or self.parked_at:
            return
        whole_trip = self.route().duration_min
        minutes = (now - self.last_move).total_seconds() / 60
        self.last_move = now
        self.progress = min(1.0, self.progress + minutes / max(whole_trip, 0.5))
        if self.progress == 1.0:
            self.parked_at = now

    def arrived(self, now: datetime) -> bool:
        return self.parked_at is not None and now >= self.parked_at + timedelta(minutes=VENUE_BUFFER_MIN)


class Phones:
    def __init__(self, adapter: DemoConditions):
        self.adapter = adapter
        self._phones: dict[str, Phone] = {}

    def add(self, reservation_id: str, start: Point, dest: Point, mode: str) -> Phone:
        phone = self._phones[reservation_id] = Phone(self.adapter, start, dest, mode)
        return phone

    def get(self, reservation_id: str) -> Phone | None:
        return self._phones.get(reservation_id)
