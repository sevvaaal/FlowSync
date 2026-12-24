"""Notification module.

Observer: DelayDetectorService (monitoring.py) tells GuestAlertObserver and
VenueAlertObserver about a delay. Strategy: the booking's sharing mode decides
what VenueAlertObserver does with it."""

from abc import ABC, abstractmethod
from dataclasses import dataclass
from datetime import datetime, timedelta

from sqlalchemy.orm import Session

from .clock import hhmm
from .models import ConsentRecord, DelayEvent, NotificationLog, Reservation, new_id
from .routing import World

MAX_RETRIES = 3
RETRY_EVERY = timedelta(seconds=30)  # 3 retries in 90 seconds (NFR-05)
PROMPT_TIMEOUT = timedelta(minutes=3)


def delay_minutes(res: Reservation) -> int:
    return max(0, round((res.adjusted_eta - res.scheduled_time).total_seconds() / 60)) if res.adjusted_eta else 0


def notify_guest(s: Session, res: Reservation, now: datetime, message: str, delay: DelayEvent | None = None):
    s.add(NotificationLog(log_id=new_id("n"), reservation_id=res.reservation_id, delay_id=delay and delay.delay_id,
                          channel="PUSH", recipient_type="GUEST", sent_at=now, delivery_status="DELIVERED",
                          message=message))


def audit(s: Session, res: Reservation, now: datetime, event: str, detail: str, shared_with: str | None = None):
    record = ConsentRecord(record_id=new_id("c"), reservation_id=res.reservation_id, event=event,
                           sharing_mode=res.sharing_mode, changed_at=now, shared_with=shared_with, detail=detail)
    s.add(record)
    return record


def share_eta(s: Session, res: Reservation, now: datetime):
    """The single place where trip data becomes visible to a venue."""
    if res.shared_eta != res.adjusted_eta:
        res.shared_eta = res.adjusted_eta
        audit(s, res, now, "ETA_SHARED", f"arrival {hhmm(res.adjusted_eta)}, " + (f"{delay_minutes(res)} min late" if delay_minutes(res) else "on time"),
              res.slot.business_id)


class NotificationGateway(ABC):
    @abstractmethod
    def send(self, payload: dict) -> bool: ...


class SimulatedGateway(NotificationGateway):
    def __init__(self, world: World):
        self.world = world

    def send(self, payload: dict) -> bool:
        return not self.world.gateway_down


@dataclass
class Retry:
    delay_id: str
    number: int
    due: datetime


class VenueDispatcher:
    """Sends a venue alert and queues the retries (ADR-04)."""

    def __init__(self, gateway: NotificationGateway):
        self.gateway = gateway
        self.retries: list[Retry] = []

    def dispatch(self, s: Session, res: Reservation, delay: DelayEvent, now: datetime, retry: int = 0) -> bool:
        payload = {"reservationId": res.reservation_id, "newEta": hhmm(res.adjusted_eta),
                   "delayMinutes": delay_minutes(res)}
        delivered = self.gateway.send(payload)
        s.add(NotificationLog(log_id=new_id("n"), reservation_id=res.reservation_id, delay_id=delay.delay_id,
                              channel="DASHBOARD", recipient_type="VENUE", sent_at=now,
                              delivery_status="DELIVERED" if delivered else "FAILED",
                              message=f"ETA {payload['newEta']}, {payload['delayMinutes']} min late"))
        self.cancel(delay.delay_id)
        if delivered:
            delay.venue_alerted_at = delay.venue_alerted_at or now
            share_eta(s, res, now)
        elif retry < MAX_RETRIES:
            self.retries.append(Retry(delay.delay_id, retry + 1, now + RETRY_EVERY))
        else:
            notify_guest(s, res, now, "We could not reach the restaurant. Please call them about your delay.", delay)
        return delivered

    def cancel(self, delay_id: str):
        self.retries = [r for r in self.retries if r.delay_id != delay_id]

    def run_due(self, s: Session, now: datetime):
        for retry in [r for r in self.retries if r.due <= now]:
            delay = s.get(DelayEvent, retry.delay_id)
            res = delay and s.get(Reservation, delay.reservation_id)
            if delay and not delay.is_resolved and may_share(res, delay):
                self.dispatch(s, res, delay, now, retry.number)
            else:
                self.cancel(retry.delay_id)


def may_share(res: Reservation, delay: DelayEvent) -> bool:
    return res.sharing_mode == "AUTO_SHARE" or (
        res.sharing_mode == "ASK_FIRST" and delay.consent_state == "APPROVED")


class NotificationStrategy(ABC):
    def __init__(self, dispatcher: VenueDispatcher):
        self.dispatcher = dispatcher

    @abstractmethod
    def execute(self, s: Session, res: Reservation, delay: DelayEvent, now: datetime): ...


class AutoShareStrategy(NotificationStrategy):
    def execute(self, s, res, delay, now):
        self.dispatcher.dispatch(s, res, delay, now)


class AskFirstStrategy(NotificationStrategy):
    """One-tap prompt that expires after 3 minutes. One approval covers the
    updates of the same delay; a refusal is final for that delay."""

    def execute(self, s, res, delay, now):
        if delay.consent_state == "APPROVED":
            self.dispatcher.dispatch(s, res, delay, now)
        elif delay.consent_state != "DECLINED":
            delay.consent_state = "PENDING"
            delay.prompt_expires_at = now + PROMPT_TIMEOUT


class PrivateStrategy(NotificationStrategy):
    def execute(self, s, res, delay, now):
        return None


class DelayObserver(ABC):
    @abstractmethod
    def on_delay_detected(self, s: Session, res: Reservation, delay: DelayEvent, now: datetime): ...


class GuestAlertObserver(DelayObserver):
    def on_delay_detected(self, s, res, delay, now):
        notify_guest(s, res, now, f"You are running {delay_minutes(res)} min late. New arrival time: "
                                  f"{hhmm(res.adjusted_eta)}.", delay)


class VenueAlertObserver(DelayObserver):
    def __init__(self, dispatcher: VenueDispatcher):
        self.strategies = {"AUTO_SHARE": AutoShareStrategy(dispatcher), "ASK_FIRST": AskFirstStrategy(dispatcher),
                           "PRIVATE": PrivateStrategy(dispatcher)}

    def on_delay_detected(self, s, res, delay, now):
        self.strategies[res.sharing_mode].execute(s, res, delay, now)
