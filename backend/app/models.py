"""The 12 tables of the data design. No table has a column for a guest's
coordinates: latitude and longitude exist only for venues."""

import secrets
from datetime import datetime

from sqlalchemy import ForeignKey, String, create_engine, event
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship, sessionmaker

ACTIVE = ("CONFIRMED", "OVERDUE", "DELAY_HOLD", "RESCHEDULED")


def new_id(prefix: str) -> str:
    return f"{prefix}-{secrets.token_hex(3)}"


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"
    user_id: Mapped[str] = mapped_column(String, primary_key=True)
    business_id: Mapped[str | None] = mapped_column(ForeignKey("businesses.business_id"))
    full_name: Mapped[str]
    email: Mapped[str] = mapped_column(unique=True)
    password_hash: Mapped[str]
    role: Mapped[str]  # GUEST, STAFF, ADMIN
    default_transport_mode: Mapped[str] = mapped_column(default="DRIVE")
    is_active: Mapped[bool] = mapped_column(default=True)  # False: blocked by an administrator


class ConsentPreference(Base):
    __tablename__ = "consent_preferences"
    consent_id: Mapped[str] = mapped_column(String, primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.user_id"), unique=True)
    default_sharing_mode: Mapped[str] = mapped_column(default="ASK_FIRST")
    share_exact_eta: Mapped[bool] = mapped_column(default=True)
    updated_at: Mapped[datetime]


class ServiceCategory(Base):
    __tablename__ = "service_categories"
    category_id: Mapped[str] = mapped_column(String, primary_key=True)
    name: Mapped[str]


class Business(Base):
    __tablename__ = "businesses"
    business_id: Mapped[str] = mapped_column(String, primary_key=True)
    category_id: Mapped[str] = mapped_column(ForeignKey("service_categories.category_id"))
    name: Mapped[str]
    address: Mapped[str]
    latitude: Mapped[float]
    longitude: Mapped[float]
    default_grace_minutes: Mapped[int] = mapped_column(default=10)
    slot_capacity: Mapped[int] = mapped_column(default=12)


class AvailabilitySlot(Base):
    __tablename__ = "availability_slots"
    slot_id: Mapped[str] = mapped_column(String, primary_key=True)
    business_id: Mapped[str] = mapped_column(ForeignKey("businesses.business_id"))
    start_time: Mapped[datetime]
    end_time: Mapped[datetime]
    remaining_capacity: Mapped[int]


class Reservation(Base):
    __tablename__ = "reservations"
    reservation_id: Mapped[str] = mapped_column(String, primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.user_id"))
    slot_id: Mapped[str] = mapped_column(ForeignKey("availability_slots.slot_id"))
    scheduled_time: Mapped[datetime]
    party_size: Mapped[int]
    status: Mapped[str] = mapped_column(default="CONFIRMED")
    adjusted_eta: Mapped[datetime | None]
    hold_minutes: Mapped[int] = mapped_column(default=0)
    sharing_mode: Mapped[str]
    transport_mode: Mapped[str]
    reminded: Mapped[bool] = mapped_column(default=False)
    # The only trip data the venue can read. Empty means "not shared".
    shared_eta: Mapped[datetime | None]

    user: Mapped[User] = relationship()
    slot: Mapped[AvailabilitySlot] = relationship()


class ConsentRecord(Base):
    """Append-only audit log: consent changes, data shares and staff actions."""

    __tablename__ = "consent_records"
    record_id: Mapped[str] = mapped_column(String, primary_key=True)
    reservation_id: Mapped[str] = mapped_column(ForeignKey("reservations.reservation_id"))
    event: Mapped[str]  # CONSENT_SET, ETA_SHARED, STATUS_CHANGED, BOOKING_CHANGED, VENUE_CHANGED
    sharing_mode: Mapped[str]
    changed_at: Mapped[datetime]
    shared_with: Mapped[str | None]
    detail: Mapped[str | None]


class RoutePlan(Base):
    __tablename__ = "route_plans"
    route_id: Mapped[str] = mapped_column(String, primary_key=True)
    reservation_id: Mapped[str] = mapped_column(ForeignKey("reservations.reservation_id"))
    recommended_departure: Mapped[datetime]
    estimated_duration_min: Mapped[int]
    eta_confidence: Mapped[str]  # HIGH, LOW
    # A booking has one ACTIVE plan. An alternative route starts as SUGGESTED
    # and becomes ACTIVE, DECLINED or EXPIRED; the plan it replaces is REPLACED.
    state: Mapped[str] = mapped_column(default="ACTIVE")
    delay_id: Mapped[str | None]  # the delay that led to a suggestion
    expires_at: Mapped[datetime | None]


class TrafficSnapshot(Base):
    __tablename__ = "traffic_snapshots"
    snapshot_id: Mapped[str] = mapped_column(String, primary_key=True)
    route_id: Mapped[str] = mapped_column(ForeignKey("route_plans.route_id"))
    captured_at: Mapped[datetime]
    congestion_level: Mapped[str]
    predicted_delay_min: Mapped[int]


class DelayEvent(Base):
    __tablename__ = "delay_events"
    delay_id: Mapped[str] = mapped_column(String, primary_key=True)
    route_id: Mapped[str] = mapped_column(ForeignKey("route_plans.route_id"))
    reservation_id: Mapped[str] = mapped_column(ForeignKey("reservations.reservation_id"))
    detected_at: Mapped[datetime]
    delay_minutes: Mapped[int]
    severity: Mapped[str]
    is_resolved: Mapped[bool] = mapped_column(default=False)
    last_alert_eta: Mapped[datetime]
    consent_state: Mapped[str] = mapped_column(default="NONE")  # NONE, PENDING, APPROVED, DECLINED, EXPIRED
    prompt_expires_at: Mapped[datetime | None]
    venue_alerted_at: Mapped[datetime | None]
    grace_rule_applied: Mapped[bool] = mapped_column(default=False)


class NotificationLog(Base):
    """One row for each attempt to deliver a message."""

    __tablename__ = "notification_logs"
    log_id: Mapped[str] = mapped_column(String, primary_key=True)
    reservation_id: Mapped[str] = mapped_column(ForeignKey("reservations.reservation_id"))
    delay_id: Mapped[str | None] = mapped_column(ForeignKey("delay_events.delay_id"))
    channel: Mapped[str]
    recipient_type: Mapped[str]  # GUEST, VENUE
    sent_at: Mapped[datetime]
    delivery_status: Mapped[str]  # DELIVERED, FAILED
    message: Mapped[str]


class ScheduleOptimization(Base):
    """Another time for a booking. Either side can suggest it; the booking
    moves when both have accepted (FR-16). None means "not answered yet"."""

    __tablename__ = "schedule_optimizations"
    opt_id: Mapped[str] = mapped_column(String, primary_key=True)
    delay_id: Mapped[str | None] = mapped_column(ForeignKey("delay_events.delay_id"))
    reservation_id: Mapped[str] = mapped_column(ForeignKey("reservations.reservation_id"))
    slot_id: Mapped[str] = mapped_column(ForeignKey("availability_slots.slot_id"))
    alternative_slot_time: Mapped[datetime]
    suggested_departure: Mapped[datetime | None]
    accepted_by_user: Mapped[bool | None]
    accepted_by_business: Mapped[bool | None]


def make_session_factory(path: str):
    """Opens the demo database and starts it empty."""
    engine = create_engine(f"sqlite:///{path}", connect_args={"check_same_thread": False, "timeout": 15})

    # Take the write lock when a transaction starts, so that a request and the
    # worker can never both act on the same stale row.
    @event.listens_for(engine, "connect")
    def _connect(conn, _):
        conn.isolation_level = None
        conn.execute("PRAGMA foreign_keys=ON")

    @event.listens_for(engine, "begin")
    def _begin(conn):
        conn.exec_driver_sql("BEGIN IMMEDIATE")

    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    return sessionmaker(engine, expire_on_commit=False)
