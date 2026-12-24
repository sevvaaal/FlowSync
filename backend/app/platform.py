"""Wires the modules together and runs the background worker."""

import asyncio
import secrets
import threading
from datetime import datetime

from sqlalchemy import or_, select

from .clock import SimClock
from .locks import SlotLocks
from .models import ACTIVE, DelayEvent, Reservation, RoutePlan, ScheduleOptimization, make_session_factory
from .monitoring import DelayDetectorService, MonitoringService
from .notifications import GuestAlertObserver, SimulatedGateway, VenueAlertObserver, VenueDispatcher
from .phones import Phones
from .reservations import ReservationService
from .routing import DemoConditions, FallbackEtaEstimator, RouteProvider, RoutingService, SimulatedMapsAdapter, World
from .seed import seed


class Platform:
    def __init__(self, db_path: str, start: datetime | None = None, maps: RouteProvider | None = None):
        self.db_path = db_path
        self.maps = maps or SimulatedMapsAdapter()
        self.start = start
        self.secret = secrets.token_hex(32)
        self.signed_out: set[str] = set()  # ids of tokens that were signed out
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
            self.waiting: set[tuple] = set()
            self._sessions = make_session_factory(self.db_path)
            self.locks = SlotLocks()
            maps = DemoConditions(self.maps, self.world)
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

    def step(self) -> bool:
        """Moves the clock one step. True if somebody now has a new question
        to answer, so that the demo can stop there."""
        with self.step_lock:
            now = self.clock.advance()
            with self.session() as s:
                self.monitoring.step(s, now)
                s.flush()
                waiting = {tuple(row) for row in s.execute(
                    select(DelayEvent.delay_id, DelayEvent.consent_state, DelayEvent.venue_alerted_at)
                    .join(Reservation, Reservation.reservation_id == DelayEvent.reservation_id)
                    .where(DelayEvent.is_resolved.is_(False), Reservation.status.in_(ACTIVE),
                           or_(DelayEvent.consent_state == "PENDING", DelayEvent.venue_alerted_at.is_not(None))))}
                waiting |= {(x,) for x in s.scalars(select(RoutePlan.route_id).where(RoutePlan.state == "SUGGESTED"))}
                waiting |= {(x,) for x in s.scalars(select(ScheduleOptimization.opt_id).where(or_(
                    ScheduleOptimization.accepted_by_user.is_(None),
                    ScheduleOptimization.accepted_by_business.is_(None))))}
            new_question = bool(waiting - self.waiting)
            self.waiting = waiting
            self.version += 1
            return new_question

    async def run_worker(self):
        while True:
            if hasattr(self.maps, "forget_old"):
                self.maps.forget_old()  # no guest position stays for 60 seconds (NFR-03)
            if not self.speed:
                await asyncio.sleep(0.1)
                continue
            await asyncio.sleep(30 / self.speed)
            if self.speed and await asyncio.to_thread(self.step):
                self.speed = 0
                self.version += 1
