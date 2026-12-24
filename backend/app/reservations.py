"""Reservation module: booking, consent and staff decisions."""

from datetime import timedelta

from sqlalchemy import select

from .clock import hhmm
from .errors import ApiError
from .models import (ACTIVE, AvailabilitySlot, Business, DelayEvent, Reservation, RoutePlan, ScheduleOptimization,
                     TrafficSnapshot, User, new_id)
from .monitoring import calm_status, due_time, latest_plan, open_delay
from .notifications import audit, notify_guest
from .routing import parse_point


MODE_NAMES = {"AUTO_SHARE": "Share", "ASK_FIRST": "Ask me", "PRIVATE": "Private"}


def free_slots(s, business_id: str, party: int, after, before=None, limit: int = 4) -> list[AvailabilitySlot]:
    query = select(AvailabilitySlot).where(AvailabilitySlot.business_id == business_id,
                                           AvailabilitySlot.remaining_capacity >= party,
                                           AvailabilitySlot.start_time > after)
    if before:
        query = query.where(AvailabilitySlot.start_time <= before)
    return list(s.scalars(query.order_by(AvailabilitySlot.start_time).limit(limit)))


def slot_json(slot: AvailabilitySlot) -> dict:
    return {"slotId": slot.slot_id, "time": hhmm(slot.start_time), "remainingCapacity": slot.remaining_capacity}


class ReservationService:
    def __init__(self, platform):
        self.p = platform

    def _active(self, s, reservation_id: str) -> Reservation:
        res = s.get(Reservation, reservation_id)
        if res is None:
            raise ApiError(404, "NOT_FOUND", "Reservation not found.")
        if res.status not in ACTIVE:
            raise ApiError(409, "NOT_ACTIVE", "This reservation is already closed.")
        return res

    def owned_by_guest(self, s, user: User, reservation_id: str, active: bool = True) -> Reservation:
        res = self._active(s, reservation_id) if active else s.get(Reservation, reservation_id)
        if res is None:
            raise ApiError(404, "NOT_FOUND", "Reservation not found.")
        if res.user_id != user.user_id:
            raise ApiError(403, "FORBIDDEN", "This reservation belongs to another guest.")
        return res

    def book_table(self, user: User, business_id, slot_id, party_size, origin, transport_mode, sharing_mode):
        """Sequence 1: lock the slot, check it, calculate the route, save."""
        start = parse_point(origin)
        with self.p.locks.hold(slot_id):
            with self.p.session() as s:
                now = self.p.clock.now
                slot = s.get(AvailabilitySlot, slot_id)
                if slot is None or slot.business_id != business_id:
                    raise ApiError(404, "NOT_FOUND", "This restaurant has no such slot.")
                if slot.start_time <= now:
                    raise ApiError(409, "SLOT_PAST", "This time has already passed.")
                self._check_seats(s, slot, party_size, party_size, now)
                venue = s.get(Business, business_id)
                dest = (venue.latitude, venue.longitude)
            eta = self.p.routing.calculate_eta(start, dest, transport_mode, now, slot.start_time, departed=False)
            with self.p.session() as s:
                slot = s.get(AvailabilitySlot, slot_id)
                # A guest who accepts an offered time does not wait for the lock.
                self._check_seats(s, slot, party_size, party_size, now)
                slot.remaining_capacity -= party_size
                res = Reservation(reservation_id=new_id("r"), user_id=user.user_id, slot_id=slot_id, status="CONFIRMED",
                                  scheduled_time=slot.start_time, party_size=party_size, adjusted_eta=eta.eta,
                                  sharing_mode=sharing_mode, transport_mode=transport_mode, hold_minutes=0)
                s.add(res)
                s.flush()
                plan = RoutePlan(route_id=new_id("p"), reservation_id=res.reservation_id,
                                 recommended_departure=eta.departure, estimated_duration_min=eta.duration_min,
                                 eta_confidence=eta.confidence)
                s.add(plan)
                s.flush()
                s.add(TrafficSnapshot(snapshot_id=new_id("t"), route_id=plan.route_id, captured_at=now,
                                      congestion_level=eta.congestion, predicted_delay_min=eta.traffic_delay_min))
                audit(s, res, now, "CONSENT_SET", f"Guest booked with “{MODE_NAMES[sharing_mode]}”")
                self.p.phones.add(res.reservation_id, start, dest, transport_mode)
                return res, eta

    @staticmethod
    def _check_seats(s, slot: AvailabilitySlot, needed: int, party_size: int, now):
        """`needed` is how many more seats this slot must give."""
        if slot.remaining_capacity >= needed:
            return
        near = timedelta(minutes=30)
        options = [x for x in free_slots(s, slot.business_id, party_size, now, slot.start_time + near, 99)
                   if x.start_time >= slot.start_time - near]
        raise ApiError(409, "SLOT_FULL", "Not enough seats left at this time.",
                       freeSlots=[slot_json(x) for x in options])

    @staticmethod
    def can_change(res: Reservation, now) -> bool:
        return res.status in ACTIVE and now < res.scheduled_time

    def change_booking(self, user: User, reservation_id: str, slot_id: str, party_size: int) -> dict:
        """The guest edits the time or the party size (FR-03). Old seats are
        given back and new ones taken in one transaction, so a failed change
        leaves the booking as it was."""
        with self.p.locks.hold(slot_id), self.p.session() as s:
            now = self.p.clock.now
            res = self.owned_by_guest(s, user, reservation_id)
            old, new = res.slot, s.get(AvailabilitySlot, slot_id)
            if new is None or new.business_id != old.business_id:
                raise ApiError(404, "NOT_FOUND", "This restaurant has no such slot.")
            if not self.can_change(res, now):
                raise ApiError(409, "TOO_LATE", "The booked time has passed. Please call the restaurant.")
            if new.start_time <= now:
                raise ApiError(409, "SLOT_PAST", "This time has already passed.")
            moved, changes = new is not old, []
            self._check_seats(s, new, party_size - (0 if moved else res.party_size), party_size, now)
            if moved:
                changes.append(f"{hhmm(res.scheduled_time)} → {hhmm(new.start_time)}")
            if party_size != res.party_size:
                changes.append(f"{res.party_size} → {party_size} guests")
            if changes:
                old.remaining_capacity += res.party_size
                new.remaining_capacity -= party_size
                res.party_size = party_size
                audit(s, res, now, "BOOKING_CHANGED", ", ".join(changes))
                notify_guest(s, res, now, f"Booking changed: table for {party_size} at {hhmm(new.start_time)}.")
            if moved:
                self._move(s, res, new, now)
            return {"reservationId": reservation_id, "status": res.status, "scheduledTime": hhmm(res.scheduled_time),
                    "partySize": res.party_size, "departureAt": hhmm(latest_plan(s, reservation_id)
                                                                     .recommended_departure)}

    def _move(self, s, res: Reservation, slot: AvailabilitySlot, now):
        """Everything that belonged to the old time ends with it: extra
        minutes, open offers, the delay, and what was shared about it."""
        res.slot, res.scheduled_time, res.hold_minutes, res.shared_eta = slot, slot.start_time, 0, None
        for offer in self.open_proposals(s, res):
            offer.accepted_by_user = False
        s.flush()
        delay = open_delay(s, res.reservation_id)
        if delay:
            self.p.detector.resolve(s, res, delay)
        res.status = calm_status(s, res)
        self.p.monitoring.booking_moved(s, res, now)

    def update_consent(self, user: User, reservation_id: str, mode: str):
        with self.p.session() as s:
            now = self.p.clock.now
            res = self.owned_by_guest(s, user, reservation_id)
            res.sharing_mode = mode
            record = audit(s, res, now, "CONSENT_SET", f"Guest switched to “{MODE_NAMES[mode]}”")
            delay = open_delay(s, reservation_id)
            if mode != "AUTO_SHARE":
                res.shared_eta = None  # withdrawn: the dashboard loses the ETA at once
            if delay:
                self.p.dispatcher.cancel(delay.delay_id)
                delay.consent_state = "NONE"
                delay.venue_alerted_at = None
                self.p.venue_observer.on_delay_detected(s, res, delay, now)
            elif mode == "AUTO_SHARE":
                self.p.detector.evaluate_delay(s, res, now)
            return record

    def decide_consent(self, user: User, delay_id: str, approved: bool) -> dict:
        with self.p.session() as s:
            delay = s.get(DelayEvent, delay_id)
            if delay is None:
                raise ApiError(404, "NOT_FOUND", "Delay not found.")
            res = self.owned_by_guest(s, user, delay.reservation_id)
            if delay.is_resolved or delay.consent_state != "PENDING":
                raise ApiError(409, "PROMPT_CLOSED", "This question is no longer open.")
            now = self.p.clock.now
            delay.consent_state = "APPROVED" if approved else "DECLINED"
            audit(s, res, now, "CONSENT_SET",
                  "Guest approved sharing this delay" if approved else "Guest declined to share this delay")
            if not approved:
                return {"dispatched": False, "deliveryStatus": "NOT_SENT", "payload": None}
            sent = self.p.dispatcher.dispatch(s, res, delay, now)
            return {"dispatched": True, "deliveryStatus": "SENT" if sent else "RETRYING",
                    "payload": {"reservationId": res.reservation_id, "newEta": hhmm(res.adjusted_eta),
                                "delayMinutes": delay.delay_minutes}}

    def cancel(self, user: User, reservation_id: str):
        with self.p.session() as s:
            res = self.owned_by_guest(s, user, reservation_id)
            self._close(s, res, "Guest cancelled the booking")

    def _close(self, s, res: Reservation, detail: str):
        delay = open_delay(s, res.reservation_id)
        if delay:
            self.p.detector.resolve(s, res, delay)
        res.status = "CANCELLED"
        res.shared_eta = None
        res.slot.remaining_capacity += res.party_size
        audit(s, res, self.p.clock.now, "STATUS_CHANGED", detail)

    def staff_action(self, user: User, reservation_id: str, action: str, new_slot_id: str | None) -> dict:
        """Sequence 3: check ownership, change the status in one transaction,
        write the audit entry and tell the guest."""
        with self.p.session() as s:
            now = self.p.clock.now
            res = s.get(Reservation, reservation_id)
            if res is None:
                raise ApiError(404, "NOT_FOUND", "Reservation not found.")
            if res.slot.business_id != user.business_id:
                raise ApiError(403, "FORBIDDEN", "This reservation belongs to another restaurant.")
            self._active(s, reservation_id)
            if action in ("HOLD_15", "HOLD_30"):
                self._hold(s, res, int(action[-2:]), now)
            elif action == "PROPOSE_SLOT":
                self._propose(s, res, new_slot_id, now)
            else:
                self._release(s, res, now)
            return {"reservationId": reservation_id, "status": self.status_for_venue(s, res),
                    "updatedTime": hhmm(due_time(res))}

    def _hold(self, s, res, minutes, now):
        res.hold_minutes += minutes
        delay = open_delay(s, res.reservation_id)
        if delay:
            self.p.detector.resolve(s, res, delay)
        res.status = "DELAY_HOLD"
        audit(s, res, now, "STATUS_CHANGED", f"Restaurant held the table +{minutes} min, until {hhmm(due_time(res))}")
        notify_guest(s, res, now, f"Your table is held +{minutes} min, until {hhmm(due_time(res))}.", delay)

    def _propose(self, s, res, slot_id, now):
        slot = slot_id and s.get(AvailabilitySlot, slot_id)
        if not slot or slot.business_id != res.slot.business_id or slot.start_time <= max(now, res.scheduled_time):
            raise ApiError(400, "BAD_SLOT", "Choose a later slot of this restaurant.")
        if slot.remaining_capacity < res.party_size:
            raise ApiError(409, "SLOT_FULL", "Not enough seats left at this time.")
        delay = open_delay(s, res.reservation_id)
        for old in self.open_proposals(s, res):
            old.accepted_by_user = False
        s.add(ScheduleOptimization(opt_id=new_id("o"), delay_id=delay and delay.delay_id, slot_id=slot_id,
                                   reservation_id=res.reservation_id, alternative_slot_time=slot.start_time))
        if delay:
            delay.grace_rule_applied = True  # staff did answer
        audit(s, res, now, "STATUS_CHANGED", f"Restaurant proposed {hhmm(slot.start_time)}")
        notify_guest(s, res, now, f"The restaurant offers you a table at {hhmm(slot.start_time)}.", delay)

    def _release(self, s, res, now):
        if not self.can_release(s, res):
            raise ApiError(409, "GRACE_ACTIVE", "The table can be released only after the grace period ends.")
        self._close(s, res, "Restaurant released the table")
        notify_guest(s, res, now, "The restaurant released your table because the waiting time is over.")

    def can_release(self, s, res) -> bool:
        grace = s.get(Business, res.slot.business_id).default_grace_minutes
        return self.p.clock.now > due_time(res) + timedelta(minutes=grace)

    @staticmethod
    def open_proposals(s, res) -> list[ScheduleOptimization]:
        return list(s.scalars(select(ScheduleOptimization).where(
            ScheduleOptimization.reservation_id == res.reservation_id,
            ScheduleOptimization.accepted_by_user.is_(None))))

    def answer_proposal(self, user: User, reservation_id: str, accepted: bool) -> dict:
        """The guest's answer moves the booking to the new slot in one step."""
        with self.p.session() as s:
            res = self.owned_by_guest(s, user, reservation_id)
            offers = self.open_proposals(s, res)
            if not offers:
                raise ApiError(409, "NO_PROPOSAL", "There is no open proposal.")
            offer, now = offers[0], self.p.clock.now
            if accepted:
                slot = s.get(AvailabilitySlot, offer.slot_id)
                if slot.remaining_capacity < res.party_size or slot.start_time <= now:
                    offer.accepted_by_user = False
                    s.commit()
                    raise ApiError(409, "SLOT_FULL", "This slot is no longer free.")
                res.slot.remaining_capacity += res.party_size
                slot.remaining_capacity -= res.party_size
                res.slot = slot
                res.scheduled_time, res.hold_minutes = slot.start_time, 0
                offer.accepted_by_user = True
                s.flush()
                delay = open_delay(s, reservation_id)
                if delay:
                    self.p.detector.resolve(s, res, delay)
                res.status = calm_status(s, res)
                audit(s, res, now, "STATUS_CHANGED", f"Guest accepted the new time {hhmm(slot.start_time)}")
            else:
                offer.accepted_by_user = False
                audit(s, res, now, "STATUS_CHANGED", "Guest declined the new time")
            return {"reservationId": reservation_id, "status": res.status, "updatedTime": hhmm(due_time(res))}

    @staticmethod
    def status_for_venue(s, res) -> str:
        """OVERDUE is trip data too, so an unshared delay stays hidden."""
        delay = open_delay(s, res.reservation_id)
        return calm_status(s, res) if delay and not delay.venue_alerted_at else res.status
