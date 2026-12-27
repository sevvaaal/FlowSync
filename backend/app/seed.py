"""Demo data. All restaurants and guests are invented. The password works only
in this local demo; every start creates a new, empty database."""

from datetime import timedelta

from .auth import hash_password
from .models import (AvailabilitySlot, Business, ConsentPreference, ConsentRecord, Reservation, RoutePlan, ServiceCategory, User)

DEMO_PASSWORD = "flowsync-demo"
_HASH = hash_password(DEMO_PASSWORD)

# The same 15 restaurants as in the prototype, here with a place on the real map.
VENUES = [
    ("b-moda", "Moda Sofrası", "Moda, Kadıköy", "Home cooking", 40.9810, 29.0260),
    ("b-karakoy", "Karaköy Balıkhane", "Karaköy, Beyoğlu", "Fish", 41.0230, 28.9750),
    ("b-emirgan", "Lale Bahçe", "Emirgan, Sarıyer", "Grill", 41.1035, 29.0535),
    ("b-bebek", "Mavi İskele", "Bebek, Beşiktaş", "Seafood", 41.0770, 29.0430),
    ("b-ortakoy", "Köşe Meze", "Ortaköy, Beşiktaş", "Meze", 41.0480, 29.0255),
    ("b-carsi", "Çarşı Ocakbaşı", "Çarşı, Beşiktaş", "Kebab", 41.0435, 29.0045),
    ("b-nisantasi", "Nar Mutfak", "Nişantaşı, Şişli", "Modern Turkish", 41.0520, 28.9920),
    ("b-bomonti", "Kırmızı Fırın", "Bomonti, Şişli", "Pizza", 41.0590, 28.9800),
    ("b-cihangir", "Teras Yedi", "Cihangir, Beyoğlu", "Mediterranean", 41.0315, 28.9835),
    ("b-balat", "Haliç Lokantası", "Balat, Fatih", "Home cooking", 41.0295, 28.9485),
    ("b-yesilkoy", "Rüzgâr Balık", "Yeşilköy, Bakırköy", "Fish", 40.9600, 28.8240),
    ("b-kuzguncuk", "Erguvan Sofra", "Kuzguncuk, Üsküdar", "Vegetarian", 41.0360, 29.0305),
    ("b-cengelkoy", "Kıyı Köfte", "Çengelköy, Üsküdar", "Köfte", 41.0505, 29.0530),
    ("b-caddebostan", "Sahil Makarna", "Caddebostan, Kadıköy", "Italian", 40.9665, 29.0630),
    ("b-atasehir", "Anadolu Tandır", "Barbaros, Ataşehir", "Kebab", 40.9905, 29.1090),
]
GUESTS = [("u-guest", "Deniz A.", "guest@flowsync.test")] + [
    (f"u-{e}", n, f"{e}@flowsync.test") for e, n in [
        ("ada", "Ada K."), ("mert", "Mert S."), ("lara", "Lara T."), ("selin", "Selin T."), ("can", "Can B."),
        ("ece", "Ece D."), ("bora", "Bora Y."), ("naz", "Naz P."), ("emre", "Emre G."), ("kaan", "Kaan U."),
        ("ipek", "İpek Ç."), ("ozan", "Ozan R.")]]
ACCOUNTS = {"b-moda": ("u-staff", "staff"), "b-karakoy": ("u-staff2", "staff2")}  # the others are called like their area


def staff_of(business_id: str) -> tuple[str, str]:
    """Id and e-mail name of the sample staff account of a restaurant."""
    return ACCOUNTS.get(business_id, (f"u-staff-{business_id[2:]}", business_id[2:]))


def planned_bookings():
    """Bookings of guests who do not use the app on the way: restaurant,
    guest, quarter hours after 19:00, party, minutes early, sharing mode."""
    yield "b-moda", "u-selin", 2, 5, 2, "AUTO_SHARE"
    yield "b-karakoy", "u-can", 4, 10, 3, "AUTO_SHARE"
    for i, (business_id, *_) in enumerate(VENUES[2:]):
        yield business_id, ["u-ece", "u-bora", "u-naz", "u-emre"][i % 4], i % 5, 2 + i % 5, i % 4, "AUTO_SHARE"
        yield (business_id, ["u-kaan", "u-ipek", "u-ozan"][i % 3], 4 + i % 6, 4 + i % 8, i % 4,
               "PRIVATE" if i % 2 else "AUTO_SHARE")


DAYS = 7  # how far ahead guests can book


def slot_id(business_id: str, start, today) -> str:
    day = "" if start.date() == today.date() else f"{start:%m%d}-"
    return f"s-{business_id[2:]}-{day}{start:%H%M}"


def seed(platform):
    now = platform.clock.now
    with platform.session() as s:
        foods = {food: f"cat-{i}" for i, food in enumerate(dict.fromkeys(v[3] for v in VENUES), 1)}
        s.add_all(ServiceCategory(category_id=i, name=food) for food, i in foods.items())
        s.flush()
        for business_id, name, address, food, lat, lon in VENUES:
            s.add(Business(business_id=business_id, category_id=foods[food], name=name, address=address,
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
        users += [User(user_id=staff_of(b)[0], full_name=f"{name} staff", email=f"{staff_of(b)[1]}@flowsync.test",
                       password_hash=_HASH, role="STAFF", business_id=b) for b, name, *_ in VENUES]
        users.append(User(user_id="u-admin", full_name="Demo Admin", email="admin@flowsync.test", password_hash=_HASH,
                          role="ADMIN"))
        s.add_all(users)
        s.flush()
        s.add_all(ConsentPreference(consent_id=f"cp-{u.user_id[2:]}", user_id=u.user_id, updated_at=now,
                                    default_sharing_mode="ASK_FIRST") for u in users if u.role == "GUEST")

        # These guests have no phone in the demo, so nothing follows their trips.
        for n, (business_id, user_id, quarter, party, early, mode) in enumerate(planned_bookings(), 1):
            start = first + timedelta(minutes=15 * quarter)
            eta, slot = start - timedelta(minutes=early), s.get(AvailabilitySlot, slot_id(business_id, start, now))
            slot.remaining_capacity -= party
            s.add(Reservation(reservation_id=f"r-plan-{n}", user_id=user_id, slot_id=slot.slot_id, status="CONFIRMED",
                              scheduled_time=start, party_size=party, adjusted_eta=eta, sharing_mode=mode,
                              shared_eta=eta if mode == "AUTO_SHARE" else None, transport_mode="TRANSIT", hold_minutes=0))
            s.flush()
            s.add(RoutePlan(route_id=f"p-plan-{n}", reservation_id=f"r-plan-{n}", eta_confidence="HIGH",
                            recommended_departure=eta - timedelta(minutes=30), estimated_duration_min=25))
            logged = [("CONSENT_SET", f"Guest booked with “{'Share' if mode == 'AUTO_SHARE' else 'Private'}”")]
            if mode == "AUTO_SHARE":
                logged.append(("ETA_SHARED", f"arrival {eta:%H:%M}"))
            s.add_all(ConsentRecord(record_id=f"c-plan-{n}-{i}", reservation_id=f"r-plan-{n}", event=event, detail=detail,
                                    sharing_mode=mode, changed_at=now, shared_with=business_id if i else None)
                      for i, (event, detail) in enumerate(logged))

    # Other bookings of the evening at the first restaurant. They walk or take the metro, so the
    # traffic control affects only the guest in the demo.
    others = [("u-ada", 0, 2, "40.9880,29.0290", "WALK", "AUTO_SHARE"),
              ("u-mert", 1, 6, "40.9905,29.0210", "WALK", "PRIVATE"),
              ("u-lara", 3, 3, "41.0670,28.9930", "TRANSIT", "AUTO_SHARE")]
    for user_id, slot, party, origin, mode, sharing in others:
        start = first + timedelta(minutes=30 * slot)
        with platform.session() as s:
            user = s.get(User, user_id)
        platform.reservations.book_table(user, "b-moda", slot_id("b-moda", start, now), party, origin, mode, sharing)
