"""Simulated guest phones. A phone stands for the guest's own device: it knows
where it is and which way it is driving. FlowSync receives one position at a
time, uses it for one calculation and forgets it."""

from dataclasses import replace
from datetime import datetime, timedelta

from .geometry import Point, locate, point_along
from .routing import VENUE_BUFFER_MIN, DemoConditions, Detour, Route


class Phone:
    def __init__(self, adapter: DemoConditions, start: Point, dest: Point, mode: str):
        self.adapter, self.home, self.mode = adapter, start, mode
        self._plan(start, dest)
        self.go_home()

    def _plan(self, start: Point, dest: Point, road: Route | None = None):
        self.start, self.dest, self._road = start, dest, road
        self.progress = 0.0
        self.parked_at: datetime | None = None
        self.offer: Route | None = None  # the alternative the guest is looking at

    @property
    def departed(self) -> bool:
        return self.last_move is not None

    def depart(self, now: datetime):
        self.last_move = self.last_move or now

    def go_home(self):
        self._plan(self.home, self.dest)
        self.last_move: datetime | None = None

    def drive_to(self, dest: Point):
        self._plan(self.position(), dest)

    def take(self, road: Route):
        """The guest accepted another route, from here on."""
        self._plan(self.position(), self.dest, road)

    def road(self) -> Route:
        if self._road is None or (self._road.source == "ESTIMATE" and self._road.detour is None):
            self._road = self.adapter.empty_road(self.start, self.dest, self.mode)
        return self._road

    def route(self) -> Route:
        """The whole trip, from the start point to the restaurant."""
        return self.adapter.with_traffic(self.road(), self.mode)

    def detour(self) -> Detour | None:
        detour = self.road().detour
        return detour and replace(detour, passed=self.progress >= locate(self.road().path, detour.point)[1] - 0.01)

    def position(self) -> Point:
        return point_along(self.road().path, self.progress)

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

    def put(self, reservation_id: str, phone: Phone):
        self._phones[reservation_id] = phone

    def get(self, reservation_id: str) -> Phone | None:
        return self._phones.get(reservation_id)
