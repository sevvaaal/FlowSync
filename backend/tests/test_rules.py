"""Single requirements that a flow test would not prove."""

import sqlite3
import time
from concurrent.futures import ThreadPoolExecutor

from tests.conftest import MASLAK


def test_last_table_is_sold_once(demo, monkeypatch):
    # A real maps API takes time to answer. Without the slot lock, all six
    # requests would pass the seat check while the first one is waiting.
    maps = demo.platform.routing.provider
    answer = maps.fetch_route
    monkeypatch.setattr(maps, "fetch_route", lambda *a: time.sleep(0.05) or answer(*a))
    with ThreadPoolExecutor(6) as pool:
        answers = list(pool.map(lambda _: demo.book(party=5), range(6)))
    codes = sorted(a.status_code for a in answers)
    assert codes == [201, 201, 409, 409, 409, 409]
    full = next(a for a in answers if a.status_code == 409).json()
    assert full["code"] == "SLOT_FULL" and {x["time"] for x in full["freeSlots"]} == {"19:45", "20:15", "20:30"}


def test_failed_alert_is_retried_three_times_in_ninety_seconds(demo):
    rid = demo.booked("AUTO_SHARE")
    demo.platform.world.gateway_down = True
    demo.drive_into_jam(rid, jam="HEAVY")
    assert len(demo.guest(rid)["sentToVenue"]) == 1
    demo.minutes(1.5)
    guest = demo.guest(rid)
    assert [x["status"] for x in guest["sentToVenue"]] == ["FAILED"] * 4
    assert any("could not reach the restaurant" in m["message"] for m in guest["messages"])
    assert demo.board(rid)["alert"] is None and demo.board(rid)["status"] == "CONFIRMED"


def test_retry_succeeds_when_the_gateway_returns(demo):
    rid = demo.booked("AUTO_SHARE")
    demo.platform.world.gateway_down = True
    demo.drive_into_jam(rid, jam="HEAVY")
    demo.platform.world.gateway_down = False
    demo.minutes(0.5)
    assert demo.board(rid)["alert"]


def test_no_new_alert_below_five_minutes(demo):
    rid = demo.booked("AUTO_SHARE")
    demo.drive_into_jam(rid)
    last, alerts = demo.guest(rid)["currentEta"], 1
    to_min = lambda t: int(t[:2]) * 60 + int(t[3:])  # noqa: E731
    for _ in range(20):
        demo.minutes(1)
        guest = demo.guest(rid)
        if len(guest["sentToVenue"]) > alerts:
            assert abs(to_min(guest["currentEta"]) - to_min(last)) >= 5
            last, alerts = guest["currentEta"], len(guest["sentToVenue"])
    assert alerts < 5


def test_maps_outage_gives_a_low_confidence_eta(demo):
    rid = demo.booked()
    demo.until(lambda: demo.guest(rid)["departed"])
    before = demo.guest(rid)["currentEta"]
    demo.platform.world.maps_down = True
    demo.minutes(3)
    guest = demo.guest(rid)
    assert (guest["etaConfidence"], guest["currentEta"]) == ("LOW", before)
    demo.platform.world.maps_down = False
    demo.minutes(1)
    assert demo.guest(rid)["etaConfidence"] == "HIGH"


def test_no_guest_position_reaches_the_database(demo):
    rid = demo.booked("AUTO_SHARE")
    demo.drive_into_jam(rid)
    demo.call("guest", "POST", "/routes/eta", reservationId=rid, origin="41.0777,29.0333", transportMode="DRIVE")
    db = sqlite3.connect(demo.platform.db_path)
    tables = [r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")]
    assert len(tables) == 12
    geo = {(t, c[1]) for t in tables for c in db.execute(f"PRAGMA table_info({t})")
           if any(word in c[1] for word in ("lat", "lon", "origin", "gps", "position")) and c[1] != "duration"}
    assert geo == {("businesses", "latitude"), ("businesses", "longitude")}
    # The restaurants have a position of their own, and one of them is near the start.
    dump = "\n".join(line for line in db.iterdump() if not line.startswith('INSERT INTO "businesses"'))
    assert MASLAK.split(",")[0][:5] not in dump and "41.077" not in dump and "29.033" not in dump


def test_every_share_is_in_the_audit_log(demo):
    rid = demo.booked("AUTO_SHARE")
    demo.drive_into_jam(rid)
    records = demo.call("guest", "GET", f"/reservations/{rid}/audit").json()["records"]
    assert records[0]["event"] == "CONSENT_SET"
    shares = [r for r in records if r["event"] == "ETA_SHARED"]
    assert shares and all(r["sharedWith"] == "b-moda" for r in shares)
    assert demo.board(rid)["eta"] in shares[-1]["detail"]


def test_access_rules(demo):
    rid = demo.booked()
    assert demo.call(None, "GET", f"/reservations/{rid}").status_code == 401
    assert demo.call("guest", "GET", "/businesses/b-moda/dashboard").status_code == 403
    assert demo.call("staff", "GET", "/businesses/b-karakoy/dashboard").status_code == 403
    assert demo.call("staff", "GET", f"/reservations/{rid}").status_code == 403

    login = demo.call(None, "POST", "/auth/login", email="staff2@flowsync.test", password="flowsync-demo").json()
    demo.tokens["other"] = login["token"]
    answer = demo.call("other", "PATCH", f"/reservations/{rid}/status", action="HOLD_15")
    assert (answer.status_code, set(answer.json())) == (403, {"code", "message"})


def test_register_and_sign_in(demo):
    new = {"fullName": "New Guest", "email": "New@flowsync.test", "password": "long-enough"}
    assert demo.call(None, "POST", "/auth/register", **new).status_code == 201
    assert demo.call(None, "POST", "/auth/register", **new).json()["code"] == "EMAIL_TAKEN"
    assert demo.call(None, "POST", "/auth/login", email=new["email"], password="wrong-pass").status_code == 401
    assert demo.call(None, "POST", "/auth/login", email=new["email"], password="long-enough").status_code == 200


def test_bad_input_uses_the_standard_error(demo):
    for answer in (demo.book(party=0), demo.book(origin="here"), demo.book(origin="nan,nan")):
        assert (answer.status_code, set(answer.json())) == (400, {"code", "message"})


def test_capacity_cannot_drop_below_booked_seats(demo):
    demo.booked(party=8)
    answer = demo.call("staff", "PATCH", "/businesses/b-moda/rules", defaultGraceMinutes=15, slotCapacity=6)
    assert answer.json()["code"] == "CAPACITY_TOO_LOW"
