"""Wires the modules together and runs the background worker."""

import asyncio
import secrets
import threading
from datetime import datetime

from .clock import SimClock
from .locks import SlotLocks
from .models import make_session_factory
from .monitoring import DelayDetectorService, MonitoringService
from .notifications import GuestAlertObserver, SimulatedGateway, VenueAlertObserver, VenueDispatcher
from .phones import Phones
from .reservations import ReservationService
from .routing import FallbackEtaEstimator, RoutingService, SimulatedMapsAdapter, World
from .seed import seed


class Platform:
    def __init__(self, db_path: str, start: datetime | None = None):
        self.db_path = db_path
        self.start = start
        self.secret = secrets.token_hex(32)
        self.step_lock = threading.RLock()
        self.version = 0
        self.speed = 0  # simulated seconds per real second; 0 means paused
        self.reset()

    def reset(self):
        with self.step_lock:
            start = self.start or datetime.now().replace(hour=18, minute=45, second=0, microsecond=0)
            self.clock = SimClock(start)
            self.world = World()
            self.speed = 0
            self._sessions = make_session_factory(self.db_path)
            self.locks = SlotLocks()
            maps = SimulatedMapsAdapter(self.world)
            self.phones = Phones(maps)
            self.routing = RoutingService(maps, FallbackEtaEstimator())
            self.dispatcher = VenueDispatcher(SimulatedGateway(self.world))
            self.venue_observer = VenueAlertObserver(self.dispatcher)
            self.detector = DelayDetectorService(self.dispatcher, [GuestAlertObserver(), self.venue_observer])
            self.monitoring = MonitoringService(self.routing, self.detector, self.dispatcher, self.phones)
            self.reservations = ReservationService(self)
            seed(self)
            self.version += 1

    def session(self):
        """One transaction: commits at the end, rolls back on an error."""
        return self._sessions.begin()

    def step(self):
        with self.step_lock:
            now = self.clock.advance()
            with self.session() as s:
                self.monitoring.step(s, now)
            self.version += 1

    async def run_worker(self):
        while True:
            if not self.speed:
                await asyncio.sleep(0.1)
                continue
            await asyncio.sleep(30 / self.speed)
            if self.speed:
                await asyncio.to_thread(self.step)
