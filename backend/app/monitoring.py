"""The ETA and alert worker (UC-03, UC-05). `step` moves the clock 30 seconds
and does everything that is due; the worker loop and the tests both call it."""

from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from .clock import hhmm
from .models import (ACTIVE, AvailabilitySlot, Business, DelayEvent, Reservation, RoutePlan, ScheduleOptimization, TrafficSnapshot,
                     new_id)
from .notifications import (PROMPT_TIMEOUT, DelayObserver, VenueDispatcher, audit, may_share, notify_guest, share_eta)
from .routing import VENUE_BUFFER_MIN, Eta, Point, Route, RouteUnavailable, RoutingService

WINDOW = timedelta(minutes=90)
REALERT = timedelta(minutes=5)  # FR-09
STAFF_RESPONSE = timedelta(minutes=5)  # UC-08, 3c
WORTH_IT = timedelta(minutes=5)  # an alternative route must save at least this


def open_delay(s: Session, reservation_id: str) -> DelayEvent | None:
    return s.scalar(select(DelayEvent).where(DelayEvent.reservation_id == reservation_id,
                                             DelayEvent.is_resolved.is_(False)))


def latest_plan(s: Session, reservation_id: str) -> RoutePlan:
    return s.scalar(select(RoutePlan).where(RoutePlan.reservation_id == reservation_id,
                                              RoutePlan.state == "ACTIVE"))


def route_offer(s: Session, reservation_id: str) -> RoutePlan | None:
    return s.scalar(select(RoutePlan).where(RoutePlan.reservation_id == reservation_id,
                                              RoutePlan.state == "SUGGESTED"))


def arrival(plan: RoutePlan) -> datetime:
    return plan.recommended_departure + timedelta(minutes=plan.estimated_duration_min + VENUE_BUFFER_MIN)


def due_time(res: Reservation) -> datetime:
    """The booked time plus any extra minutes the restaurant granted."""
    return res.scheduled_time + timedelta(minutes=res.hold_minutes)


def calm_status(s: Session, res: Reservation) -> str:
    """The status of a booking that has no open delay."""
    if res.hold_minutes:
        return "DELAY_HOLD"
    moved = s.scalar(select(ScheduleOptimization).join(AvailabilitySlot).where(
        ScheduleOptimization.reservation_id == res.reservation_id, ScheduleOptimization.accepted_by_user.is_(True),
        ScheduleOptimization.accepted_by_business.is_(True),
        AvailabilitySlot.business_id == res.slot.business_id).limit(1))
    return "RESCHEDULED" if moved else "CONFIRMED"


def venue_of(s: Session, res: Reservation) -> Business:
    return s.get(Business, res.slot.business_id)


def time_requests(s: Session, res: Reservation) -> list[ScheduleOptimization]:
    """New times the guest asked for and the restaurant has not answered."""
    return list(s.scalars(select(ScheduleOptimization).where(
        ScheduleOptimization.reservation_id == res.reservation_id, ScheduleOptimization.accepted_by_user.is_(True),
        ScheduleOptimization.accepted_by_business.is_(None))))


class DelayDetectorService:
    def __init__(self, dispatcher: VenueDispatcher, observers: list[DelayObserver]):
        self.dispatcher = dispatcher
        self.observers = observers

    def resolve(self, s: Session, res: Reservation, delay: DelayEvent):
        delay.is_resolved = True
        self.dispatcher.cancel(delay.delay_id)
        # What the guest was asked, or asked for, because of this delay.
        if offer := route_offer(s, res.reservation_id):
            offer.state = "EXPIRED"
        for request in time_requests(s, res):
            request.accepted_by_business = False
        res.status = calm_status(s, res)

    def evaluate_delay(self, s: Session, res: Reservation, now: datetime) -> DelayEvent | None:
        """Returns the delay if the guest was alerted about it just now."""
        alerted = None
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
                alerted = delay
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
        return alerted

    def notify_observers(self, s: Session, res: Reservation, delay: DelayEvent, now: datetime):
        for observer in self.observers:
            observer.on_delay_detected(s, res, delay, now)


class MonitoringService:
    def __init__(self, routing: RoutingService, detector: DelayDetectorService, dispatcher: VenueDispatcher, phones):
        self.routing = routing
        self.detector = detector
        self.dispatcher = dispatcher
        self.phones = phones
        self.suggest_routes = True

    def update_eta(self, s: Session, res: Reservation, origin: Point, departed: bool, now: datetime) -> Eta:
        result = self.refresh_plan(s, res, origin, departed, now)
        if delay := self.detector.evaluate_delay(s, res, now):
            self._suggest_route(s, res, delay, origin, now)
        return result

    def faster_route(self, res: Reservation, origin: Point, dest: Point, now: datetime) -> Route | None:
        """Another road that saves enough time (FR-13)."""
        try:
            road = self.routing.provider.fetch_alternative(origin, dest, res.transport_mode)
        except RouteUnavailable:
            return None
        travel = timedelta(minutes=round(road.duration_min) + VENUE_BUFFER_MIN) if road else None
        return road if road and res.adjusted_eta - (now + travel) >= WORTH_IT else None

    def _suggest_route(self, s: Session, res: Reservation, delay: DelayEvent, origin: Point, now: datetime):
        phone, rid = self.phones.get(res.reservation_id), res.reservation_id
        declined = s.scalar(select(RoutePlan).where(RoutePlan.delay_id == delay.delay_id,
                                                    RoutePlan.state == "DECLINED").limit(1))
        if not self.suggest_routes or not phone or phone.detour() or declined or route_offer(s, rid):
            return
        venue = venue_of(s, res)
        road = self.faster_route(res, origin, (venue.latitude, venue.longitude), now)
        if not road:
            return
        phone.offer = road
        plan = RoutePlan(route_id=new_id("p"), reservation_id=rid, recommended_departure=now.replace(second=0),
                         estimated_duration_min=round(road.duration_min), eta_confidence="HIGH", state="SUGGESTED",
                         delay_id=delay.delay_id, expires_at=now + PROMPT_TIMEOUT)
        s.add(plan)
        notify_guest(s, res, now, f"Faster route over {road.detour.name}: arrive at {hhmm(arrival(plan))} instead of "
                                  f"{hhmm(res.adjusted_eta)}.", delay)

    def refresh_plan(self, s: Session, res: Reservation, origin: Point, departed: bool, now: datetime) -> Eta:
        """A new ETA and departure time, without looking for a delay."""
        venue = venue_of(s, res)
        phone = self.phones.get(res.reservation_id)
        result = self.routing.calculate_eta(origin, (venue.latitude, venue.longitude), res.transport_mode, now,
                                            due_time(res), departed, res.adjusted_eta, phone and phone.detour())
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
        for offer in s.scalars(select(RoutePlan).where(RoutePlan.state == "SUGGESTED", RoutePlan.expires_at <= now)):
            offer.state = "EXPIRED"
        for res in s.scalars(select(Reservation).where(Reservation.status.in_(ACTIVE))).all():
            phone = self.phones.get(res.reservation_id)
            if phone is None:  # a sample guest without the app simply arrives
                if now >= res.adjusted_eta:
                    self._complete(s, res, now)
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
        if phone.departed:
            return
        if res.reminded:
            phone.depart(now)  # the simulated guest follows the reminder a minute later
        elif now >= plan.recommended_departure:
            res.reminded = True
            notify_guest(s, res, now, f"Time to leave. The trip takes about {plan.estimated_duration_min} min.")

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
