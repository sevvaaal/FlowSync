"""Demo data. All restaurants and guests are invented. The password works only
in this local demo; every start creates a new, empty database."""

from datetime import timedelta

from .auth import hash_password
from .models import AvailabilitySlot, Business, ConsentPreference, ServiceCategory, User

DEMO_PASSWORD = "flowsync-demo"
_HASH = hash_password(DEMO_PASSWORD)

VENUES = [
    ("b-moda", "Moda Sofrası", "Moda, Kadıköy", 40.9810, 29.0260),
    ("b-karakoy", "Karaköy Balıkhane", "Karaköy, Beyoğlu", 41.0230, 28.9750),
]
GUESTS = [("u-guest", "Demo Guest", "guest@flowsync.test"), ("u-ada", "Ada K.", "ada@flowsync.test"),
          ("u-mert", "Mert S.", "mert@flowsync.test"), ("u-lara", "Lara T.", "lara@flowsync.test")]
STAFF = [("u-staff", "Moda Staff", "staff@flowsync.test", "b-moda"),
         ("u-staff2", "Karaköy Staff", "staff2@flowsync.test", "b-karakoy")]


DAYS = 7  # how far ahead guests can book


def slot_id(business_id: str, start, today) -> str:
    day = "" if start.date() == today.date() else f"{start:%m%d}-"
    return f"s-{business_id[2:]}-{day}{start:%H%M}"


def seed(platform):
    now = platform.clock.now
    with platform.session() as s:
        s.add(ServiceCategory(category_id="cat-restaurant", name="Restaurant"))
        s.flush()
        for business_id, name, address, lat, lon in VENUES:
            s.add(Business(business_id=business_id, category_id="cat-restaurant", name=name, address=address,
                           latitude=lat, longitude=lon, default_grace_minutes=10, slot_capacity=12))
        s.flush()
        first = now.replace(hour=19, minute=0)
        for business_id, *_ in VENUES:
            for i in range(DAYS * 13):  # every 15 minutes from 19:00 to 22:00
                start = first + timedelta(days=i // 13, minutes=15 * (i % 13))
                s.add(AvailabilitySlot(slot_id=slot_id(business_id, start, now), business_id=business_id,
                                       start_time=start, end_time=start + timedelta(minutes=15),
                                       remaining_capacity=12))
        users = [User(user_id=i, full_name=n, email=e, password_hash=_HASH, role="GUEST") for i, n, e in GUESTS]
        users += [User(user_id=i, full_name=n, email=e, password_hash=_HASH, role="STAFF", business_id=b)
                  for i, n, e, b in STAFF]
        users.append(User(user_id="u-admin", full_name="Demo Admin", email="admin@flowsync.test", password_hash=_HASH,
                          role="ADMIN"))
        s.add_all(users)
        s.flush()
        s.add_all(ConsentPreference(consent_id=f"cp-{u.user_id[2:]}", user_id=u.user_id, updated_at=now,
                                    default_sharing_mode="ASK_FIRST") for u in users if u.role == "GUEST")

    # Other bookings of the evening. They walk or take the metro, so the
    # traffic control affects only the guest in the demo.
    others = [("u-ada", 0, 2, "40.9880,29.0290", "WALK", "AUTO_SHARE"),
              ("u-mert", 1, 6, "40.9905,29.0210", "WALK", "PRIVATE"),
              ("u-lara", 3, 3, "41.0670,28.9930", "TRANSIT", "AUTO_SHARE")]
    for user_id, slot, party, origin, mode, sharing in others:
        start = first + timedelta(minutes=30 * slot)
        with platform.session() as s:
            user = s.get(User, user_id)
        platform.reservations.book_table(user, "b-moda", slot_id("b-moda", start, now), party, origin, mode, sharing)
