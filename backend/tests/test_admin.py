"""The administrator: accounts and consent records (FR-02, FR-27, US-15)."""

import pytest

from app.seed import DEMO_PASSWORD


@pytest.fixture
def admin(demo):
    demo.tokens["admin"] = demo.call(None, "POST", "/auth/login", email="admin@flowsync.test",
                                     password=DEMO_PASSWORD).json()["token"]
    return demo


def test_admin_proves_what_was_shared(admin):
    rid = admin.booked("AUTO_SHARE")
    admin.drive_into_jam(rid)
    row = next(b for b in admin.call("admin", "GET", "/admin/bookings").json()["bookings"] if b["id"] == rid)
    assert (row["guestName"], row["businessName"], row["scheduledTime"]) == ("Demo Guest", "Moda Sofrası", "20:00")
    log = admin.call("admin", "GET", f"/reservations/{rid}/audit").json()["records"]
    assert len(log) == row["records"] > 1
    assert {"CONSENT_SET", "ETA_SHARED"} <= {r["event"] for r in log} and all(r["changedAt"] for r in log)


def test_admin_list_has_no_trip_data(admin):
    rid = admin.booked("PRIVATE")
    admin.drive_into_jam(rid)
    row = next(b for b in admin.call("admin", "GET", "/admin/bookings").json()["bookings"] if b["id"] == rid)
    assert set(row) == {"id", "guestName", "businessName", "scheduledTime", "sharingMode", "records"}
    assert admin.call("admin", "GET", f"/reservations/{rid}").status_code == 403
    assert admin.call("admin", "GET", f"/reservations/{rid}/route").status_code == 403


def test_a_blocked_account_is_out_at_once_and_can_return(admin):
    rid = admin.booked()
    blocked = admin.call("admin", "PATCH", "/admin/users/u-guest", active=False)
    assert blocked.json()["active"] is False
    assert admin.call("guest", "GET", "/reservations").status_code == 401
    again = admin.call(None, "POST", "/auth/login", email="guest@flowsync.test", password=DEMO_PASSWORD)
    assert (again.status_code, again.json()["code"]) == (403, "ACCOUNT_BLOCKED")
    wrong = admin.call(None, "POST", "/auth/login", email="guest@flowsync.test", password="not-this-one")
    assert wrong.json()["code"] == "BAD_CREDENTIALS"  # a stranger does not learn about the block
    assert admin.board(rid)["status"] == "CONFIRMED"
    admin.call("admin", "PATCH", "/admin/users/u-guest", active=True)
    assert admin.call("guest", "GET", "/reservations").status_code == 200


def test_new_staff_see_only_their_restaurant(admin):
    new = {"fullName": "New Host", "email": "Host@flowsync.test", "password": "long-enough", "businessId": "b-karakoy"}
    assert admin.call("admin", "POST", "/admin/staff", **new).status_code == 201
    assert admin.call("admin", "POST", "/admin/staff", **new).json()["code"] == "EMAIL_TAKEN"
    assert admin.call("admin", "POST", "/admin/staff", **{**new, "businessId": "b-none"}).status_code == 404
    admin.tokens["host"] = admin.call(None, "POST", "/auth/login", email=new["email"],
                                      password=new["password"]).json()["token"]
    assert admin.call("host", "GET", "/businesses/b-karakoy/dashboard").status_code == 200
    assert admin.call("host", "GET", "/businesses/b-moda/dashboard").status_code == 403


def test_only_admins_and_never_themselves(admin):
    for who, status in (("guest", 403), ("staff", 403), (None, 401)):
        assert admin.call(who, "GET", "/admin/users").status_code == status
        assert admin.call(who, "GET", "/admin/bookings").status_code == status
        assert admin.call(who, "PATCH", "/admin/users/u-admin", active=False).status_code == status
        assert admin.call(who, "POST", "/admin/staff", fullName="X", email="x@flowsync.test", password="long-enough",
                          businessId="b-moda").status_code == status
    assert admin.call("admin", "PATCH", "/admin/users/u-admin", active=False).json()["code"] == "OWN_ACCOUNT"
    users = admin.call("admin", "GET", "/admin/users").json()["users"]
    assert not any("password" in key.lower() or "hash" in key.lower() for u in users for key in u)
