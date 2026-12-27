"""The guest edits a booking (FR-03)."""

import threading
from concurrent.futures import ThreadPoolExecutor

from app.errors import ApiError
from app.seed import DEMO_PASSWORD


def change(demo, rid, slot="2000", party=4, who="guest", venue="moda"):
    return demo.call(who, "PATCH", f"/reservations/{rid}", slotId=f"s-{venue}-{slot}", partySize=party)


def seats(demo):
    rows = demo.call("guest", "GET", "/businesses").json()["businesses"]
    return {x["time"]: x["remainingCapacity"] for b in rows if b["businessId"] == "b-moda" for x in b["slots"]}


def test_new_time_moves_the_seats_and_the_departure(demo):
    free = seats(demo)
    rid = demo.booked()
    before = demo.guest(rid)["departureAt"]
    answer = change(demo, rid, "2100", 6)
    assert answer.status_code == 200
    guest = demo.guest(rid)
    assert (guest["scheduledTime"], guest["partySize"], guest["status"]) == ("21:00", 6, "CONFIRMED")
    assert int(guest["departureAt"][:2]) == int(before[:2]) + 1 and guest["departureAt"][3:] == before[3:]
    assert seats(demo) == {**free, "21:00": free["21:00"] - 6}
    assert demo.board(rid)["guestChange"] == {"time": "18:45", "detail": "20:00 → 21:00, 4 → 6 guests"}
    demo.until(lambda: demo.guest(rid)["status"] == "COMPLETED")
    assert demo.guest(rid)["sentToVenue"] == []


def test_party_size_counts_the_seats_the_guest_already_has(demo):
    rid = demo.booked(party=8)  # 4 of 12 seats are left
    assert change(demo, rid, party=12).status_code == 200
    assert "20:00" in seats(demo) and seats(demo)["20:00"] == 0
    assert change(demo, rid, party=2).status_code == 200
    assert seats(demo)["20:00"] == 10


def test_a_full_time_changes_nothing(demo):
    rid = demo.booked(party=7)
    free = seats(demo)
    answer = change(demo, rid, "1930", 7)  # 6 seats left
    assert (answer.status_code, answer.json()["code"]) == (409, "SLOT_FULL")
    assert [x["time"] for x in answer.json()["freeSlots"]] == ["19:00", "19:15", "19:45"]
    assert seats(demo) == free and demo.guest(rid)["scheduledTime"] == "20:00"
    assert demo.board(rid)["guestChange"] is None


def test_saving_without_a_change_does_nothing(demo):
    rid = demo.booked()
    assert change(demo, rid).status_code == 200
    assert demo.guest(rid)["messages"] == [] and demo.board(rid)["guestChange"] is None


def test_moving_to_another_day_ends_the_delay_and_what_was_shared(demo):
    rid = demo.booked("ASK_FIRST")
    demo.drive_into_jam(rid)
    demo.call("guest", "POST", f"/delays/{demo.guest(rid)['consentPrompt']['delayId']}/consent-decision", approved=True)
    demo.call("staff", "PATCH", f"/reservations/{rid}/status", action="PROPOSE_SLOT", newSlotId="s-moda-2030")
    assert demo.board(rid)["alert"] and demo.guest(rid)["proposal"]
    late = change(demo, rid, "2130")
    assert (late.status_code, late.json()["code"]) == (409, "NEEDS_APPROVAL")  # FR-16: not without the restaurant
    assert change(demo, rid, party=5).status_code == 200
    assert change(demo, rid, "1219-2130").status_code == 200
    guest, row = demo.guest(rid), demo.board(rid, "2026-12-19")
    assert (guest["status"], guest["proposal"], guest["consentPrompt"]) == ("CONFIRMED", None, None)
    assert (row["status"], row["scheduledTime"], row["eta"], row["alert"]) == ("CONFIRMED", "21:30", None, None)
    assert demo.board(rid) is None
    assert not guest["departed"] and guest["progress"] == 0  # the guest turned around
    demo.minutes(120)
    assert demo.guest(rid)["status"] == "CONFIRMED"


def test_an_earlier_time_the_guest_cannot_make_is_a_new_delay(demo):
    rid = demo.booked("ASK_FIRST")
    demo.minutes(5)
    change(demo, rid, "1900")
    guest = demo.guest(rid)
    assert guest["status"] == "OVERDUE" and guest["consentPrompt"]
    assert demo.board(rid)["status"] == "CONFIRMED" and demo.board(rid)["eta"] is None


def test_nothing_is_shared_before_the_monitoring_window(demo):
    rid = demo.booked("AUTO_SHARE")
    change(demo, rid, "2200")
    assert demo.board(rid)["eta"] is None


def test_who_may_change_what(demo):
    rid = demo.booked()
    assert change(demo, rid, who="staff").status_code == 403
    assert change(demo, rid, who=None).status_code == 401
    assert demo.call("guest", "PATCH", f"/reservations/{rid}", slotId="s-nowhere-2000", partySize=2).status_code == 404
    assert change(demo, rid, party=0).status_code == 400
    demo.tokens["other"] = demo.call(None, "POST", "/auth/register", fullName="Other", email="other@flowsync.test",
                                     password="long-enough").json()["token"]
    assert change(demo, rid, "2100", who="other").status_code == 403
    demo.call("guest", "POST", f"/reservations/{rid}/cancel")
    assert change(demo, rid, "2100").json()["code"] == "NOT_ACTIVE"


def test_no_change_after_the_booked_time(demo):
    rid = demo.booked("AUTO_SHARE")
    demo.drive_into_jam(rid)
    demo.until(lambda: demo.platform.clock.now.strftime("%H:%M") == "20:00")
    assert demo.guest(rid)["canChange"] is False
    assert change(demo, rid, "2100").json()["code"] == "TOO_LATE"


def test_two_guests_cannot_move_to_the_same_last_seats(demo):
    rids = [demo.booked(party=5), demo.booked(party=5)]
    demo.booked(slot="2100", party=6)
    with ThreadPoolExecutor(2) as pool:
        answers = list(pool.map(lambda rid: change(demo, rid, "2100", 5), rids))
    assert sorted(a.status_code for a in answers) == [200, 409]
    assert seats(demo)["21:00"] == 1


def test_accepted_offer_during_a_slow_booking_does_not_oversell(demo, monkeypatch):
    rid = demo.booked(party=8)
    demo.call("staff", "PATCH", f"/reservations/{rid}/status", action="PROPOSE_SLOT", newSlotId="s-moda-2100")
    maps, asked, go_on = demo.platform.routing.provider, threading.Event(), threading.Event()

    answer = maps.fetch_route

    def slow(*trip):
        asked.set()
        go_on.wait(5)
        return answer(*trip)

    monkeypatch.setattr(maps, "fetch_route", slow)
    with ThreadPoolExecutor(1) as pool:
        booking = pool.submit(demo.book, slot="2100", party=8)
        asked.wait(5)
        demo.call("guest", "POST", f"/reservations/{rid}/proposal-answer", accepted=True)
        go_on.set()
        assert booking.result().json()["code"] == "SLOT_FULL"
    assert seats(demo)["21:00"] == 4


def test_booking_for_another_day(demo):
    days = demo.call("guest", "GET", "/businesses").json()["days"]
    assert [d["label"] for d in days][:2] == ["Today", "Sat 19 Dec"] and len(days) == 7
    tomorrow = demo.call("guest", "GET", "/businesses?date=2026-12-19").json()["businesses"][0]["slots"]
    assert (tomorrow[0]["time"], len(tomorrow)) == ("19:00", 13)
    other = demo.booked("AUTO_SHARE")
    tonight = demo.guest(other)["departureAt"]
    demo.call("guest", "POST", f"/reservations/{other}/cancel")
    demo.platform.world.traffic = "JAM"  # tonight, not tomorrow
    rid = demo.booked("AUTO_SHARE", slot="1219-2000")
    guest = demo.guest(rid)
    assert (guest["day"]["label"], guest["scheduledTime"], guest["departureAt"]) == ("Sat 19 Dec", "20:00", tonight)
    assert demo.board(rid) is None and demo.board(rid, "2026-12-19")["eta"] is None
    demo.minutes(150)
    assert demo.guest(rid)["messages"] == [] and not demo.guest(rid)["departed"]
    assert demo.call("staff", "GET", "/businesses/b-moda/dashboard?date=soon").status_code == 400


def test_another_restaurant_gets_the_booking_without_its_history(demo):
    rid = demo.booked("AUTO_SHARE")
    demo.drive_into_jam(rid)
    assert change(demo, rid, "2030", venue="karakoy").status_code == 200
    guest = demo.guest(rid)
    assert (guest["businessName"], guest["scheduledTime"]) == ("Karaköy Balıkhane", "20:30")
    assert demo.board(rid) is None and seats(demo)["20:00"] == 12
    demo.tokens["staff2"] = demo.call(None, "POST", "/auth/login", email="staff2@flowsync.test",
                                      password=DEMO_PASSWORD).json()["token"]
    row = demo.call("staff2", "GET", "/businesses/b-karakoy/dashboard").json()["bookings"][-1]
    assert row["id"] == rid and "Moda" not in str(row) and row["status"] in ("CONFIRMED", "OVERDUE")
    demo.platform.world.traffic = "CLEAR"
    demo.until(lambda: demo.guest(rid)["status"] == "COMPLETED")


def test_a_failed_change_leaves_the_trip_as_it_was(demo, monkeypatch):
    rid = demo.booked()
    demo.until(lambda: demo.guest(rid)["departed"])
    demo.minutes(5)
    before = demo.guest(rid)

    def broken(*_):
        raise ApiError(400, "NO_ROUTE", "No route found.")

    monkeypatch.setattr(demo.platform.routing.provider, "fetch_route", broken)
    assert change(demo, rid, "2030", venue="karakoy").status_code == 400
    monkeypatch.undo()
    assert demo.guest(rid) == before
