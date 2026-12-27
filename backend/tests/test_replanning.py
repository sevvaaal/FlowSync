"""What a late guest can do: another road (FR-13, FR-14) and another time (FR-15, FR-16)."""

import pytest



def late(demo, sharing="PRIVATE", **kw):
    rid = demo.booked(sharing, **kw)
    demo.drive_into_jam(rid)
    return rid


def answer_route(demo, rid, accepted, who="guest"):
    return demo.call(who, "POST", f"/reservations/{rid}/route-answer", accepted=accepted)


def ask(demo, rid, slot, who="guest"):
    return demo.call(who, "POST", f"/reservations/{rid}/time-request", slotId=f"s-moda-{slot}")


def staff(demo, rid, action):
    return demo.call("staff", "PATCH", f"/reservations/{rid}/status", action=action)


def test_faster_route_is_offered_and_taken(demo):
    rid = late(demo)
    before = demo.guest(rid)
    offer = before["routeOffer"]
    assert offer["eta"] < before["currentEta"] and before["via"] is None
    assert answer_route(demo, rid, True).json()["eta"] == offer["eta"]
    after = demo.guest(rid)
    assert (after["currentEta"], after["routeOffer"], after["via"]) == (offer["eta"], None, "another road")
    assert after["routeId"] != before["routeId"]
    demo.until(lambda: demo.guest(rid)["status"] == "COMPLETED")
    arrived = demo.platform.clock.now.strftime("%H:%M")
    assert abs(int(arrived[3:]) - int(offer["eta"][3:])) <= 2


def test_a_shared_delay_follows_the_new_route(demo):
    rid = late(demo, "AUTO_SHARE")
    assert demo.board(rid)["alert"]
    answer_route(demo, rid, True)
    guest, row = demo.guest(rid), demo.board(rid)
    assert row["eta"] == guest["currentEta"]
    assert guest["status"] == "CONFIRMED" and row["alert"] is None  # in time again


def test_a_declined_route_is_not_offered_again(demo):
    rid = demo.booked("PRIVATE")
    demo.drive_into_jam(rid, "HEAVY")
    eta = demo.guest(rid)["currentEta"]
    answer_route(demo, rid, False)
    demo.platform.world.traffic = "JAM"  # a second alert for the same delay
    for _ in range(15):
        demo.minutes(1)
        assert demo.guest(rid)["routeOffer"] is None
    assert demo.guest(rid)["currentEta"] > eta
    assert answer_route(demo, rid, True).json()["code"] == "NO_ROUTE_OFFER"


def test_a_route_offer_expires_after_three_minutes(demo):
    rid = late(demo)
    demo.minutes(2)
    assert demo.guest(rid)["routeOffer"]
    demo.minutes(1.5)
    assert demo.guest(rid)["routeOffer"] is None


def test_a_later_answer_uses_the_current_position(demo):
    rid = late(demo)
    demo.minutes(2)
    here = demo.platform.phones.get(rid).position()
    assert answer_route(demo, rid, True).status_code == 200
    assert demo.platform.phones.get(rid).start == here


@pytest.mark.parametrize("mode, origin", [("WALK", "41.0000,29.0300"), ("DRIVE", "40.9900,29.0300")])
def test_no_offer_without_another_road(demo, mode, origin):
    rid = demo.booked("PRIVATE", mode=mode, origin=origin, slot="1900")
    demo.platform.world.traffic = "JAM"
    demo.minutes(30)
    assert demo.guest(rid)["routeOffer"] is None


def test_no_offer_while_the_maps_are_down(demo):
    rid = demo.booked("PRIVATE")
    demo.until(lambda: demo.guest(rid)["departed"])
    demo.platform.world.traffic = "JAM"
    demo.platform.world.maps_down = True
    demo.minutes(20)
    assert demo.guest(rid)["routeOffer"] is None


def test_new_time_needs_the_restaurant(demo):
    rid = demo.booked("PRIVATE")
    demo.drive_into_jam(rid, "HEAVY")
    guest = demo.guest(rid)
    options = [x["time"] for x in guest["timeOptions"]]
    assert len(options) == 2 and all("20:00" < x for x in options)
    slot = options[0].replace(":", "")
    assert ask(demo, rid, slot).status_code == 201
    guest, row = demo.guest(rid), demo.board(rid)
    assert (guest["scheduledTime"], guest["requestedTime"], guest["timeOptions"]) == ("20:00", options[0], [])
    # A private guest tells the time they ask for, not the trip behind it.
    assert (row["requestedTime"], row["eta"], row["alert"], row["status"]) == (options[0], None, None, "CONFIRMED")
    assert staff(demo, rid, "ACCEPT_TIME").json()["status"] == "RESCHEDULED"
    guest = demo.guest(rid)
    assert (guest["scheduledTime"], guest["status"], guest["requestedTime"]) == (options[0], "RESCHEDULED", None)
    assert staff(demo, rid, "ACCEPT_TIME").json()["code"] == "NO_REQUEST"


def test_a_declined_time_changes_nothing(demo):
    rid = demo.booked("PRIVATE")
    demo.drive_into_jam(rid, "HEAVY")
    slot = demo.guest(rid)["timeOptions"][0]
    demo.call("guest", "POST", f"/reservations/{rid}/time-request", slotId=slot["slotId"])
    staff(demo, rid, "DECLINE_TIME")
    guest = demo.guest(rid)
    assert (guest["scheduledTime"], guest["requestedTime"], guest["status"]) == ("20:00", None, "OVERDUE")
    assert "cannot offer" in guest["messages"][0]["message"] and guest["timeOptions"]


def test_time_requests_are_checked(demo):
    rid = demo.booked("PRIVATE")
    assert ask(demo, rid, "2030").json()["code"] == "NOT_OFFERED"  # on time
    demo.drive_into_jam(rid, "HEAVY")
    assert ask(demo, rid, "2045").json()["code"] == "NOT_OFFERED"  # more than 30 minutes later
    assert ask(demo, rid, "2000").json()["code"] == "NOT_OFFERED"
    assert ask(demo, rid, "2100", who="staff").status_code == 403
    slot = demo.guest(rid)["timeOptions"][0]
    demo.call("guest", "POST", f"/reservations/{rid}/time-request", slotId=slot["slotId"])
    demo.booked("PRIVATE", slot=slot["time"].replace(":", ""), party=10)  # the seats go to somebody else
    assert staff(demo, rid, "ACCEPT_TIME").json()["code"] == "SLOT_FULL"
    assert demo.guest(rid)["scheduledTime"] == "20:00" and demo.guest(rid)["requestedTime"] is None


def test_the_faster_route_ends_an_open_request(demo):
    rid = demo.booked("PRIVATE", slot="2015")
    demo.drive_into_jam(rid, "HEAVY")
    slot = demo.guest(rid)["timeOptions"][0]
    demo.call("guest", "POST", f"/reservations/{rid}/time-request", slotId=slot["slotId"])
    answer_route(demo, rid, True)
    assert demo.guest(rid)["status"] == "CONFIRMED" and demo.board(rid)["requestedTime"] is None


