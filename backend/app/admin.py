"""What an administrator can do: manage accounts and check consent records
(US-15). An administrator sees no trip data except what the log proves."""

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import func, select

from .auth import get_platform, hash_password, require
from .clock import when
from .errors import ApiError
from .models import AvailabilitySlot, Business, ConsentRecord, Reservation, User, new_id

router = APIRouter(prefix="/api/v1/admin")
admin_only = require("ADMIN")


class Register(BaseModel):
    fullName: str = Field(min_length=1, max_length=80)
    email: str = Field(pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$", max_length=120)
    password: str = Field(min_length=8, max_length=72)


class NewStaff(Register):
    businessId: str


class AccountChange(BaseModel):
    active: bool


def user_json(user: User, venue: str | None) -> dict:
    return {"userId": user.user_id, "fullName": user.full_name, "email": user.email, "role": user.role,
            "businessName": venue, "active": user.is_active}


@router.get("/users")
def list_users(_: User = Depends(admin_only), p=Depends(get_platform)):
    with p.session() as s:
        rows = s.execute(select(User, Business.name).outerjoin(Business, Business.business_id == User.business_id)
                         .order_by(User.role, User.full_name))
        return {"users": [user_json(user, venue) for user, venue in rows]}


@router.patch("/users/{user_id}")
def change_account(user_id: str, body: AccountChange, admin: User = Depends(admin_only), p=Depends(get_platform)):
    """Blocking ends every session of the account. Its bookings stay."""
    if user_id == admin.user_id:
        raise ApiError(409, "OWN_ACCOUNT", "You cannot block your own account.")
    with p.session() as s:
        user = s.get(User, user_id)
        if user is None:
            raise ApiError(404, "NOT_FOUND", "Account not found.")
        user.is_active = body.active
        venue = s.get(Business, user.business_id) if user.business_id else None
        return user_json(user, venue and venue.name)


@router.post("/staff", status_code=201)
def add_staff(body: NewStaff, _: User = Depends(admin_only), p=Depends(get_platform)):
    email, password_hash = body.email.lower(), hash_password(body.password)
    with p.session() as s:
        venue = s.get(Business, body.businessId)
        if venue is None:
            raise ApiError(404, "NOT_FOUND", "Restaurant not found.")
        if s.scalar(select(func.count()).select_from(User).where(User.email == email)):
            raise ApiError(409, "EMAIL_TAKEN", "An account with this e-mail already exists.")
        user = User(user_id=new_id("u"), full_name=body.fullName.strip(), email=email, password_hash=password_hash,
                    role="STAFF", business_id=venue.business_id, is_active=True)
        s.add(user)
        return user_json(user, venue.name)


@router.get("/bookings")
def list_bookings(_: User = Depends(admin_only), p=Depends(get_platform)):
    """All bookings with the size of their consent log. The log itself is
    GET /reservations/{id}/audit."""
    with p.session() as s:
        records = (select(func.count()).select_from(ConsentRecord)
                   .where(ConsentRecord.reservation_id == Reservation.reservation_id).scalar_subquery())
        rows = s.execute(select(Reservation, User.full_name, Business.name, records)
                         .join(User, User.user_id == Reservation.user_id)
                         .join(AvailabilitySlot, AvailabilitySlot.slot_id == Reservation.slot_id)
                         .join(Business, Business.business_id == AvailabilitySlot.business_id)
                         .order_by(Reservation.scheduled_time, User.full_name))
        return {"bookings": [{"id": r.reservation_id, "guestName": guest, "businessName": venue,
                              "scheduledTime": when(r.scheduled_time, p.clock.now), "sharingMode": r.sharing_mode,
                              "records": count} for r, guest, venue, count in rows]}
