"""The ETA and alert worker (UC-03, UC-05). `step` moves the clock 30 seconds
and does everything that is due; the worker loop and the tests both call it."""

from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from .clock import hhmm
from .models import (ACTIVE, Business, DelayEvent, Reservation, RoutePlan, ScheduleOptimization, TrafficSnapshot,
                     new_id)
from .notifications import (DelayObserver, VenueDispatcher, audit, may_share, notify_guest, share_eta)
from .routing import Eta, Point, RoutingService

WINDOW = timedelta(minutes=90)
REALERT = timedelta(minutes=5)  # FR-09
STAFF_RESPONSE = timedelta(minutes=5)  # UC-08, 3c


def open_delay(s: Session, reservation_id: str) -> DelayEvent | None:
    return s.scalar(select(DelayEvent).where(DelayEvent.reservation_id == reservation_id,
                                             DelayEvent.is_resolved.is_(False)))


def latest_plan(s: Session, reservation_id: str) -> RoutePlan:
    return s.scalar(select(RoutePlan).where(RoutePlan.reservation_id == reservation_id))


def due_time(res: Reservation) -> datetime:
    """The booked time plus any extra minutes the restaurant granted."""
    return res.scheduled_time + timedelta(minutes=res.hold_minutes)


def calm_status(s: Session, res: Reservation) -> str:
    """The status of a booking that has no open delay."""
    if res.hold_minutes:
        return "DELAY_HOLD"
    moved = s.scalar(select(ScheduleOptimization).where(
        ScheduleOptimization.reservation_id == res.reservation_id, ScheduleOptimization.accepted_by_user.is_(True)))
    return "RESCHEDULED" if moved else "CONFIRMED"


def venue_of(s: Session, res: Reservation) -> Business:
    return s.get(Business, res.slot.business_id)


class DelayDetectorService:
    def __init__(self, dispatcher: VenueDispatcher, observers: list[DelayObserver]):
        self.dispatcher = dispatcher
        self.observers = observers

    def resolve(self, s: Session, res: Reservation, delay: DelayEvent):
        delay.is_resolved = True
        self.dispatcher.cancel(delay.delay_id)
        res.status = calm_status(s, res)

    def evaluate_delay(self, s: Session, res: Reservation, now: datetime):
        grace = timedelta(minutes=venue_of(s, res).default_grace_minutes)
        late = res.adjusted_eta > due_time(res) + grace
        delay = open_delay(s, res.reservation_id)
        minutes = round((res.adjusted_eta - res.scheduled_time).total_seconds() / 60)
        if late:
            is_new = delay is None
            if is_new:
                delay = DelayEvent(delay_id=new_id("d"), route_id=latest_plan(s, res.reservation_id).route_id,
                                   reservation_id=res.reservation_id, detected_at=now, delay_minutes=minutes,
                                   severity="LOW", last_alert_eta=res.adjusted_eta, consent_state="NONE",
                                   is_resolved=False)
                s.add(delay)
                res.status = "OVERDUE"
            delay.delay_minutes = minutes
            delay.severity = "HIGH" if minutes >= 30 else "MEDIUM" if minutes >= 15 else "LOW"
            if is_new or abs(res.adjusted_eta - delay.last_alert_eta) >= REALERT:
                delay.last_alert_eta = res.adjusted_eta
                s.flush()
                self.notify_observers(s, res, delay, now)
        elif delay:
            self.resolve(s, res, delay)
            notify_guest(s, res, now, f"Good news: you should arrive at {hhmm(res.adjusted_eta)}, "
                                      "within the time the restaurant allows.", delay)
            delay = None
        # Keep the restaurant's live ETA fresh, but never ahead of the alert.
        if delay is None:
            if res.sharing_mode == "AUTO_SHARE":
                share_eta(s, res, now)
        elif delay.venue_alerted_at and may_share(res, delay):
            share_eta(s, res, now)

    def notify_observers(self, s: Session, res: Reservation, delay: DelayEvent, now: datetime):
        for observer in self.observers:
            observer.on_delay_detected(s, res, delay, now)


class MonitoringService:
    def __init__(self, routing: RoutingService, detector: DelayDetectorService, dispatcher: VenueDispatcher, phones):
        self.routing = routing
        self.detector = detector
        self.dispatcher = dispatcher
        self.phones = phones

    def update_eta(self, s: Session, res: Reservation, origin: Point, departed: bool, now: datetime) -> Eta:
        result = self.refresh_plan(s, res, origin, departed, now)
        self.detector.evaluate_delay(s, res, now)
        return result

    def refresh_plan(self, s: Session, res: Reservation, origin: Point, departed: bool, now: datetime) -> Eta:
        """A new ETA and departure time, without looking for a delay."""
        venue = venue_of(s, res)
        result = self.routing.calculate_eta(origin, (venue.latitude, venue.longitude), res.transport_mode, now,
                                            due_time(res), departed, res.adjusted_eta)
        plan = latest_plan(s, res.reservation_id)
        plan.recommended_departure = result.departure
        plan.estimated_duration_min = result.duration_min
        plan.eta_confidence = result.confidence
        s.add(TrafficSnapshot(snapshot_id=new_id("t"), route_id=plan.route_id, captured_at=now,
                              congestion_level=result.congestion, predicted_delay_min=result.traffic_delay_min))
        res.adjusted_eta = result.eta
        return result

    def booking_moved(self, s: Session, res: Reservation, now: datetime):
        """The guest chose another time: plan the trip again. Before the
        monitoring window nothing about the trip is evaluated or shared."""
        phone = self.phones.get(res.reservation_id)
        refresh = self.update_eta if now >= res.scheduled_time - WINDOW else self.refresh_plan
        refresh(s, res, phone.position(), phone.departed, now)

    def step(self, s: Session, now: datetime):
        self.dispatcher.run_due(s, now)
        self._expire_prompts(s, now)
        for res in s.scalars(select(Reservation).where(Reservation.status.in_(ACTIVE))).all():
            phone = self.phones.get(res.reservation_id)
            if phone is None:
                continue
            phone.move(now)
            if phone.arrived(now):
                self._complete(s, res, now)
            elif now.second == 0 and now >= res.scheduled_time - WINDOW:
                self.update_eta(s, res, phone.position(), phone.departed, now)
                self._remind(s, res, phone, now)
        self._apply_grace_rule(s, now)

    def _remind(self, s, res, phone, now):
        plan = latest_plan(s, res.reservation_id)
        if not phone.departed and not res.reminded and now >= plan.recommended_departure:
            res.reminded = True
            notify_guest(s, res, now, f"Time to leave. The trip takes about {plan.estimated_duration_min} min.")
            phone.depart(now)  # the simulated guest follows the reminder

    def _complete(self, s, res, now):
        delay = open_delay(s, res.reservation_id)
        if delay:
            self.detector.resolve(s, res, delay)
        res.status = "COMPLETED"
        notify_guest(s, res, now, "You have arrived. Enjoy your meal!")

    def _expire_prompts(self, s, now):
        for delay in s.scalars(select(DelayEvent).where(DelayEvent.consent_state == "PENDING")):
            if delay.is_resolved or delay.prompt_expires_at <= now:
                delay.consent_state = "EXPIRED"
                if not delay.is_resolved:
                    notify_guest(s, s.get(Reservation, delay.reservation_id), now,
                                 "No answer, so nothing was shared with the restaurant.", delay)

    def _apply_grace_rule(self, s, now):
        for delay in s.scalars(select(DelayEvent).where(DelayEvent.is_resolved.is_(False),
                                                        DelayEvent.venue_alerted_at.is_not(None),
                                                        DelayEvent.grace_rule_applied.is_(False))):
            if now >= delay.venue_alerted_at + STAFF_RESPONSE:
                delay.grace_rule_applied = True
                res = s.get(Reservation, delay.reservation_id)
                until = due_time(res) + timedelta(minutes=venue_of(s, res).default_grace_minutes)
                audit(s, res, now, "STATUS_CHANGED", f"No staff answer in 5 min: table kept until {hhmm(until)}")
                notify_guest(s, res, now, f"The restaurant has not answered yet. Your table is kept until "
                                          f"{hhmm(until)}.", delay)
