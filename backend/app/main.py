"""HTTP layer of FlowSync: the 9 endpoints of the API design, a few helpers the
two screens need, and the demo controls."""

import asyncio
import os
import tempfile
from contextlib import asynccontextmanager
from datetime import date as Day
from datetime import datetime, time, timedelta
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from sqlalchemy import func, select, text

from . import admin
from .admin import Register
from .auth import current_user, get_platform, hash_password, read_token, require, session_json, verify_password
from .clock import day_name, hhmm
from .errors import ApiError
from .models import (AvailabilitySlot, Business, ConsentPreference, ConsentRecord, NotificationLog, Reservation, ServiceCategory,
                     User, new_id)
from .monitoring import arrival, due_time, latest_plan, open_delay, route_offer, time_requests
from .notifications import delay_minutes
from .osm import OsmMapsAdapter, RememberedRoutes
from .platform import Platform
from .reservations import free_slots, may_depart, slot_json
from .routing import TRAFFIC, VENUE_BUFFER_MIN, SimulatedMapsAdapter, parse_point
from .seed import GUESTS, staff_of

SharingMode = Literal["AUTO_SHARE", "ASK_FIRST", "PRIVATE"]
TransportMode = Literal["DRIVE", "TRANSIT", "WALK"]
FRONTEND = Path(__file__).resolve().parents[2] / "frontend" / "dist"


class Login(BaseModel):
    email: str
    password: str


class Booking(BaseModel):
    businessId: str
    slotId: str
    partySize: int = Field(ge=1, le=12)
    origin: str
    transportMode: TransportMode
    sharingMode: SharingMode


class BookingChange(BaseModel):
    slotId: str
    partySize: int = Field(ge=1, le=12)


class EtaRequest(BaseModel):
    reservationId: str
    origin: str
    transportMode: TransportMode


class Consent(BaseModel):
    sharingMode: SharingMode


class Decision(BaseModel):
    approved: bool


class Answer(BaseModel):
    accepted: bool


class StatusChange(BaseModel):
    action: Literal["HOLD_15", "HOLD_30", "PROPOSE_SLOT", "ACCEPT_TIME", "DECLINE_TIME", "RELEASE"]
    newSlotId: str | None = None


class TimeRequest(BaseModel):
    slotId: str


class Rules(BaseModel):
    defaultGraceMinutes: int = Field(ge=0, le=60)
    slotCapacity: int = Field(ge=1, le=200)


class DemoSettings(BaseModel):
    speed: Literal[0, 30, 60, 120] | None = None
    traffic: Literal["CLEAR", "HEAVY", "JAM"] | None = None
    mapsDown: bool | None = None
    gatewayDown: bool | None = None


class Advance(BaseModel):
    minutes: int = Field(ge=1, le=120)
    untilEvent: bool = False  # stop at the next message about a booking that is not sample data


class TripPlan(BaseModel):
    slotId: str
    origin: str
    transportMode: TransportMode


class Preference(BaseModel):
    sharingMode: SharingMode


# The places a guest can start from on the screens.
STARTS = {"Maslak": (41.1050, 29.0250), "Beşiktaş": (41.0430, 29.0070), "Ataşehir": (40.9920, 29.1240)}

api = APIRouter(prefix="/api/v1")
guest_only = require("GUEST")
staff_only = require("STAFF")


# ---------- the 9 designed endpoints

@api.post("/auth/login")
def login(body: Login, p: Platform = Depends(get_platform)):
    with p.session() as s:
        user = s.scalar(select(User).where(User.email == body.email.strip().lower()))
    if not verify_password(body.password, user):
        raise ApiError(401, "BAD_CREDENTIALS", "Wrong e-mail or password.")
    return session_json(user, p.secret)


@api.post("/reservations", status_code=201)
def create_reservation(body: Booking, user: User = Depends(guest_only), p: Platform = Depends(get_platform)):
    res, eta = p.reservations.book_table(user, body.businessId, body.slotId, body.partySize, body.origin,
                                         body.transportMode, body.sharingMode)
    return {"reservationId": res.reservation_id, "status": res.status, "initialEta": hhmm(eta.eta),
            "departureAt": hhmm(eta.departure)}


@api.get("/reservations/{reservation_id}")
def get_reservation(reservation_id: str, user: User = Depends(guest_only), p: Platform = Depends(get_platform)):
    with p.session() as s:
        return guest_view(p, s, p.reservations.owned_by_guest(s, user, reservation_id, active=False))


@api.post("/routes/eta")
def calculate_eta(body: EtaRequest, user: User = Depends(guest_only), p: Platform = Depends(get_platform)):
    origin = parse_point(body.origin)
    with p.session() as s:
        res = p.reservations.owned_by_guest(s, user, body.reservationId)
        res.transport_mode = body.transportMode
        phone = p.phones.get(res.reservation_id)
        eta = p.monitoring.update_eta(s, res, origin, bool(phone and phone.departed), p.clock.now)
    return {"eta": hhmm(eta.eta), "durationMin": eta.duration_min, "venueBufferMin": VENUE_BUFFER_MIN,
            "confidence": eta.confidence}


@api.patch("/reservations/{reservation_id}/consent")
def change_consent(reservation_id: str, body: Consent, user: User = Depends(guest_only),
                   p: Platform = Depends(get_platform)):
    record = p.reservations.update_consent(user, reservation_id, body.sharingMode)
    return {"recordId": record.record_id, "sharingMode": body.sharingMode, "changedAt": record.changed_at.isoformat()}


@api.post("/delays/{delay_id}/consent-decision")
def consent_decision(delay_id: str, body: Decision, user: User = Depends(guest_only),
                     p: Platform = Depends(get_platform)):
    return p.reservations.decide_consent(user, delay_id, body.approved)


@api.get("/businesses/{business_id}/dashboard")
def dashboard(business_id: str, date: Day | None = None, user: User = Depends(staff_only),
              p: Platform = Depends(get_platform)):
    own_venue(user, business_id)
    day = date or p.clock.now.date()
    with p.session() as s:
        venue = s.get(Business, business_id)
        rows = s.scalars(select(Reservation).join(AvailabilitySlot)
                         .where(AvailabilitySlot.business_id == business_id,
                                Reservation.scheduled_time.between(*whole_day(day)))
                         .order_by(Reservation.scheduled_time))
        return {"now": hhmm(p.clock.now), "date": day.isoformat(), "days": open_days(p, s, whole_day(p.clock.now.date())[0]),
                "business": {"businessId": business_id, "name": venue.name,
                             "defaultGraceMinutes": venue.default_grace_minutes, "slotCapacity": venue.slot_capacity},
                "bookings": [venue_view(p, s, r) for r in rows]}


@api.patch("/reservations/{reservation_id}/status")
def change_status(reservation_id: str, body: StatusChange, user: User = Depends(staff_only),
                  p: Platform = Depends(get_platform)):
    return p.reservations.staff_action(user, reservation_id, body.action, body.newSlotId)


@api.patch("/businesses/{business_id}/rules")
def change_rules(business_id: str, body: Rules, user: User = Depends(staff_only),
                 p: Platform = Depends(get_platform)):
    own_venue(user, business_id)
    with p.session() as s:
        venue = s.get(Business, business_id)
        slots = s.scalars(select(AvailabilitySlot).where(AvailabilitySlot.business_id == business_id)).all()
        change = body.slotCapacity - venue.slot_capacity
        if any(slot.remaining_capacity + change < 0 for slot in slots):
            raise ApiError(409, "CAPACITY_TOO_LOW", "Some times already have more guests than this.")
        for slot in slots:
            slot.remaining_capacity += change
        venue.slot_capacity, venue.default_grace_minutes = body.slotCapacity, body.defaultGraceMinutes
    return {"businessId": business_id, **body.model_dump()}


# ---------- what the screens need besides the 9 endpoints

@api.post("/auth/register", status_code=201)
def register(body: Register, p: Platform = Depends(get_platform)):
    email = body.email.lower()
    password_hash = hash_password(body.password)
    with p.session() as s:
        if s.scalar(select(func.count()).select_from(User).where(User.email == email)):
            raise ApiError(409, "EMAIL_TAKEN", "An account with this e-mail already exists.")
        user = User(user_id=new_id("u"), full_name=body.fullName.strip(), email=email, password_hash=password_hash,
                    role="GUEST", is_active=True)
        s.add(user)
        s.flush()
        s.add(ConsentPreference(consent_id=new_id("cp"), user_id=user.user_id, updated_at=p.clock.now))
    return session_json(user, p.secret)


@api.post("/auth/logout")
def logout(claims: dict = Depends(read_token), p: Platform = Depends(get_platform)):
    p.signed_out.add(claims["jti"])
    return {"signedOut": True}


@api.get("/businesses")
def list_businesses(date: Day | None = None, _: User = Depends(current_user), p: Platform = Depends(get_platform)):
    """The restaurants with their free times on one day."""
    roads = SimulatedMapsAdapter()  # a rough time for the list, without a request to the maps service

    def drive_times(b: Business) -> dict:
        return {name: round(roads.fetch_route(at, (b.latitude, b.longitude), "DRIVE").duration_min * TRAFFIC[p.world.traffic])
                for name, at in STARTS.items()}

    start, end = whole_day(date or p.clock.now.date())
    with p.session() as s:
        return {"now": hhmm(p.clock.now), "date": start.date().isoformat(), "days": open_days(p, s, p.clock.now), "businesses": [
            {"businessId": b.business_id, "name": b.name, "address": b.address, "food": food,
             "position": [b.latitude, b.longitude], "driveMinutes": drive_times(b),
             "slots": [slot_json(x) for x in free_slots(s, b.business_id, 0, max(p.clock.now, start), end, 99)]}
            for b, food in s.execute(select(Business, ServiceCategory.name).join(ServiceCategory))]}


@api.post("/routes/plan")
def plan_trip(body: TripPlan, _: User = Depends(guest_only), p: Platform = Depends(get_platform)):
    """When to leave, before the guest books. Nothing is saved."""
    with p.session() as s:
        slot = s.get(AvailabilitySlot, body.slotId)
        if slot is None:
            raise ApiError(404, "NOT_FOUND", "This time does not exist.")
        venue, start = s.get(Business, slot.business_id), slot.start_time
        dest = (venue.latitude, venue.longitude)
    eta = p.routing.calculate_eta(parse_point(body.origin), dest, body.transportMode, p.clock.now, start, departed=False)
    return {"departureAt": hhmm(eta.departure), "durationMin": eta.duration_min, "confidence": eta.confidence}


@api.get("/preferences")
def preferences(user: User = Depends(guest_only), p: Platform = Depends(get_platform)):
    with p.session() as s:
        return {"sharingMode": own_preference(s, user).default_sharing_mode}


@api.patch("/preferences")
def change_preferences(body: Preference, user: User = Depends(guest_only), p: Platform = Depends(get_platform)):
    """What the next booking starts with. Bookings that exist do not change."""
    with p.session() as s:
        row = own_preference(s, user)
        row.default_sharing_mode, row.updated_at = body.sharingMode, p.clock.now
    return body


def own_preference(s, user: User) -> ConsentPreference:
    return s.scalar(select(ConsentPreference).where(ConsentPreference.user_id == user.user_id))


@api.post("/reservations/{reservation_id}/depart")
def depart(reservation_id: str, user: User = Depends(guest_only), p: Platform = Depends(get_platform)):
    return p.reservations.depart(user, reservation_id)


@api.get("/reservations")
def my_reservations(user: User = Depends(guest_only), p: Platform = Depends(get_platform)):
    with p.session() as s:
        rows = s.scalars(select(Reservation).where(Reservation.user_id == user.user_id)
                         .order_by(Reservation.scheduled_time))
        return {"now": hhmm(p.clock.now), "reservations": [guest_view(p, s, r) for r in rows]}


@api.patch("/reservations/{reservation_id}")
def change_booking(reservation_id: str, body: BookingChange, user: User = Depends(guest_only),
                   p: Platform = Depends(get_platform)):
    return p.reservations.change_booking(user, reservation_id, body.slotId, body.partySize)


@api.post("/reservations/{reservation_id}/cancel")
def cancel(reservation_id: str, user: User = Depends(guest_only), p: Platform = Depends(get_platform)):
    p.reservations.cancel(user, reservation_id)
    return {"reservationId": reservation_id, "status": "CANCELLED"}


@api.post("/reservations/{reservation_id}/proposal-answer")
def proposal_answer(reservation_id: str, body: Answer, user: User = Depends(guest_only),
                    p: Platform = Depends(get_platform)):
    return p.reservations.answer_proposal(user, reservation_id, body.accepted)


@api.get("/reservations/{reservation_id}/audit")
def audit_log(reservation_id: str, user: User = Depends(require("GUEST", "ADMIN")),
              p: Platform = Depends(get_platform)):
    with p.session() as s:
        if user.role == "GUEST":
            p.reservations.owned_by_guest(s, user, reservation_id, active=False)
        rows = s.scalars(select(ConsentRecord).where(ConsentRecord.reservation_id == reservation_id)
                         .order_by(text("consent_records.rowid")))
        return {"records": [{"recordId": r.record_id, "event": r.event, "sharingMode": r.sharing_mode,
                             "changedAt": hhmm(r.changed_at), "sharedWith": r.shared_with, "detail": r.detail}
                            for r in rows]}


@api.get("/reservations/{reservation_id}/route")
def trip_route(reservation_id: str, user: User = Depends(guest_only), p: Platform = Depends(get_platform)):
    """The line on the guest's own map. The restaurant has no access to it."""
    with p.session() as s:
        res = p.reservations.owned_by_guest(s, user, reservation_id)
        route = p.phones.get(res.reservation_id).route()
        return {"path": route.path, "source": route.source}


@api.post("/reservations/{reservation_id}/route-answer")
def route_answer(reservation_id: str, body: Answer, user: User = Depends(guest_only),
                 p: Platform = Depends(get_platform)):
    return p.reservations.answer_route(user, reservation_id, body.accepted)


@api.post("/reservations/{reservation_id}/time-request", status_code=201)
def time_request(reservation_id: str, body: TimeRequest, user: User = Depends(guest_only),
                 p: Platform = Depends(get_platform)):
    return p.reservations.request_time(user, reservation_id, body.slotId)


def whole_day(day: Day) -> tuple[datetime, datetime]:
    return datetime.combine(day, time.min), datetime.combine(day, time.max)


def day_json(p: Platform, day: Day) -> dict:
    return {"date": day.isoformat(), "label": "Today" if day == p.clock.now.date() else day_name(day)}


def open_days(p: Platform, s, since: datetime) -> list[dict]:
    """The days with times to book after `since`."""
    days = s.scalars(select(func.date(AvailabilitySlot.start_time)).where(AvailabilitySlot.start_time > since)
                     .distinct().order_by(text("1")))
    return [day_json(p, Day.fromisoformat(d)) for d in days]


def own_venue(user: User, business_id: str):
    if user.business_id != business_id:
        raise ApiError(403, "FORBIDDEN", "This restaurant is not yours.")


def log_json(row: NotificationLog) -> dict:
    return {"id": row.log_id, "time": hhmm(row.sent_at), "status": row.delivery_status, "message": row.message}


def guest_view(p: Platform, s, res: Reservation) -> dict:
    plan, delay = latest_plan(s, res.reservation_id), open_delay(s, res.reservation_id)
    venue, phone = s.get(Business, res.slot.business_id), p.phones.get(res.reservation_id)
    logs = s.scalars(select(NotificationLog).where(NotificationLog.reservation_id == res.reservation_id)
                     .order_by(text("notification_logs.rowid DESC"))).all()
    offers = p.reservations.open_proposals(s, res)
    pending = delay is not None and delay.consent_state == "PENDING"
    road, asked = route_offer(s, res.reservation_id), time_requests(s, res)
    return {
        "id": res.reservation_id, "businessId": venue.business_id, "slotId": res.slot_id,
        "canChange": p.reservations.can_change(res, p.clock.now), "status": res.status, "scheduledTime": hhmm(res.scheduled_time),
        "day": day_json(p, res.scheduled_time.date()), "currentEta": hhmm(res.adjusted_eta), "etaConfidence": plan.eta_confidence, "businessName": venue.name,
        "partySize": res.party_size, "tableHeldUntil": hhmm(due_time(res)),
        "graceMinutes": venue.default_grace_minutes, "delayMinutes": delay_minutes(res),
        "departureAt": hhmm(plan.recommended_departure), "durationMin": plan.estimated_duration_min,
        "transportMode": res.transport_mode, "sharingMode": res.sharing_mode,
        "sharedEta": hhmm(res.shared_eta), "departed": bool(phone and phone.departed),
        "reminded": bool(res.reminded), "canDepart": may_depart(s, res, phone, p.clock.now),
        "progress": round(phone.progress, 3) if phone else 0,
        "consentPrompt": {"delayId": delay.delay_id, "expiresAt": hhmm(delay.prompt_expires_at)} if pending else None,
        "proposal": {"time": hhmm(offers[0].alternative_slot_time)} if offers else None,
        "routeId": plan.route_id, "via": phone.road().detour.name if phone and phone.road().detour else None,
        "routeOffer": {"via": phone.offer.detour.name, "eta": hhmm(arrival(road)),
                       "expiresAt": hhmm(road.expires_at)} if road and phone and phone.offer else None,
        "timeOptions": [slot_json(x) for x in p.reservations.time_options(s, res, p.clock.now)],
        "requestedTime": hhmm(asked[0].alternative_slot_time) if asked else None,
        "messages": [log_json(x) for x in logs if x.recipient_type == "GUEST"],
        "sentToVenue": [log_json(x) for x in logs if x.recipient_type == "VENUE"],
    }


def venue_view(p: Platform, s, res: Reservation) -> dict:
    """Everything the restaurant may know. Only shared trip data is read here."""
    delay = open_delay(s, res.reservation_id)
    alerted = delay is not None and delay.venue_alerted_at is not None
    late = round((res.shared_eta - res.scheduled_time).total_seconds() / 60) if res.shared_eta else None
    active = res.status not in ("COMPLETED", "CANCELLED")
    offers = p.reservations.open_proposals(s, res)
    # A restaurant is not told where the booking was before.
    change = s.scalar(select(ConsentRecord).where(ConsentRecord.reservation_id == res.reservation_id,
                                                  ConsentRecord.event.in_(("BOOKING_CHANGED", "VENUE_CHANGED")))
                      .order_by(text("consent_records.rowid DESC")).limit(1))
    change = change if change and change.event == "BOOKING_CHANGED" else None
    asked = time_requests(s, res)
    slots = free_slots(s, res.slot.business_id, res.party_size, max(p.clock.now, res.scheduled_time), limit=99) if active else []
    if res.shared_eta:  # only times that solve the delay
        grace = timedelta(minutes=s.get(Business, res.slot.business_id).default_grace_minutes)
        slots = [x for x in slots if x.start_time + grace >= res.shared_eta]
    return {
        "id": res.reservation_id, "guestName": res.user.full_name, "partySize": res.party_size,
        "scheduledTime": hhmm(res.scheduled_time), "status": p.reservations.status_for_venue(s, res),
        "eta": hhmm(res.shared_eta), "delayMinutes": max(0, late) if late is not None else None,
        "tableHeldUntil": hhmm(due_time(res)), "canRelease": active and p.reservations.can_release(s, res),
        "alert": {"receivedAt": hhmm(delay.venue_alerted_at), "answerBy":
                  hhmm(delay.venue_alerted_at + timedelta(minutes=5)),
                  "graceRuleApplied": delay.grace_rule_applied} if alerted else None,
        "proposedTime": hhmm(offers[0].alternative_slot_time) if offers else None,
        "requestedTime": hhmm(asked[0].alternative_slot_time) if asked else None,
        "guestChange": {"time": hhmm(change.changed_at), "detail": change.detail} if change else None,
        "freeSlots": [slot_json(x) for x in slots],
    }


# ---------- demo controls (this app is a local demo, so they need no sign-in)

demo = APIRouter(prefix="/api/v1/demo")


def demo_json(p: Platform) -> dict:
    return {"now": hhmm(p.clock.now), "speed": p.speed, "traffic": p.world.traffic, "mapsDown": p.world.maps_down,
            "gatewayDown": p.world.gateway_down, "trial": bool(p.trial)}


@demo.get("/state")
def demo_state(p: Platform = Depends(get_platform)):
    return demo_json(p)


@demo.patch("/state")
def demo_change(body: DemoSettings, p: Platform = Depends(get_platform)):
    p.trial = None  # somebody else moves the clock now
    if body.speed is not None:
        p.speed = body.speed
    if body.traffic is not None:
        p.world.traffic = body.traffic
    if body.mapsDown is not None:
        p.world.maps_down = body.mapsDown
    if body.gatewayDown is not None:
        p.world.gateway_down = body.gatewayDown
    return demo_json(p)


@demo.post("/advance")
def demo_advance(body: Advance, p: Platform = Depends(get_platform)):
    p.trial = None
    def messages():
        with p.session() as s:
            return s.scalar(select(func.count()).select_from(NotificationLog).join(Reservation).where(
                Reservation.user_id.not_in([user_id for user_id, *_ in GUESTS[1:]])))

    before = messages() if body.untilEvent else 0
    for _ in range(body.minutes * 2):
        if p.step() or (body.untilEvent and messages() != before):
            p.speed = 0
            break
    return demo_json(p)


@demo.post("/reset")
def demo_reset(p: Platform = Depends(get_platform)):
    p.reset()
    return demo_json(p)


@demo.post("/session/{role}")
def demo_session(role: Literal["guest", "staff", "admin"], business: str = "b-moda", p: Platform = Depends(get_platform)):
    with p.session() as s:
        user = s.get(User, staff_of(business)[0] if role == "staff" else f"u-{role}")
        if user is None:
            raise ApiError(404, "NOT_FOUND", "There is no such restaurant.")
        return session_json(user, p.secret)


@demo.get("/restaurants")
def demo_restaurants(p: Platform = Depends(get_platform)):
    """For the list of sample accounts on the sign-in page."""
    with p.session() as s:
        return [{"businessId": b.business_id, "name": b.name} for b in s.scalars(select(Business))]


@demo.post("/trial/{role}")
def demo_trial(role: Literal["guest", "staff"], p: Platform = Depends(get_platform)):
    p.join_trial(role)
    return demo_session(role, p=p, business="b-moda")


def maps_from_env():
    """Real roads by default; FLOWSYNC_MAPS=simulated works without internet."""
    if os.environ.get("FLOWSYNC_MAPS", "osm") == "simulated":
        return None
    return RememberedRoutes(OsmMapsAdapter(os.environ.get("FLOWSYNC_OSRM_URL", "https://routing.openstreetmap.de")))


def create_app(platform: Platform | None = None) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI):
        worker = asyncio.create_task(app.state.platform.run_worker())
        yield
        worker.cancel()

    app = FastAPI(title="FlowSync demo API", version="0.1.0", lifespan=lifespan)
    app.state.platform = platform or Platform(
        os.environ.get("FLOWSYNC_DB", str(Path(tempfile.gettempdir()) / "flowsync-demo.db")), maps=maps_from_env())

    @app.exception_handler(ApiError)
    async def on_api_error(_, exc: ApiError):
        return JSONResponse(exc.body, exc.status)

    @app.exception_handler(RequestValidationError)
    async def on_bad_request(_, exc: RequestValidationError):
        first = exc.errors()[0]
        field = ".".join(str(x) for x in first["loc"][1:])
        return JSONResponse({"code": "BAD_REQUEST", "message": f"{field}: {first['msg']}"}, 400)

    @app.middleware("http")
    async def mark_changes(request: Request, call_next):
        response = await call_next(request)
        if request.method != "GET":
            app.state.platform.version += 1
        return response

    @app.websocket("/api/v1/live")
    async def live(ws: WebSocket):
        """Tells the screens that something changed. It carries no booking
        data; each screen then reads what its own token allows."""
        await ws.accept()
        seen = -1
        try:
            while True:
                if app.state.platform.version != seen:
                    seen = app.state.platform.version
                    await ws.send_json({"version": seen})
                await asyncio.sleep(0.1)
        except (WebSocketDisconnect, RuntimeError):
            pass

    app.include_router(api)
    app.include_router(admin.router)
    app.include_router(demo)
    if FRONTEND.is_dir():
        app.mount("/", StaticFiles(directory=FRONTEND, html=True), name="frontend")
    return app
