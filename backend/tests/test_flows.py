"""The three sequence diagrams, end to end."""


def test_guest_on_time_is_never_marked_late(demo):
    rid = demo.booked()
    seen = set()
    demo.until(lambda: seen.add(demo.guest(rid)["status"]) or demo.guest(rid)["status"] == "COMPLETED")
    assert seen == {"CONFIRMED", "COMPLETED"}
    assert demo.guest(rid)["sentToVenue"] == []


def test_auto_share_alerts_the_restaurant(demo):
    rid = demo.booked("AUTO_SHARE")
    demo.drive_into_jam(rid)
    row, guest = demo.board(rid), demo.guest(rid)
    assert row["status"] == "OVERDUE" and row["alert"]
    assert row["eta"] == guest["currentEta"] and row["delayMinutes"] == guest["delayMinutes"] > 10


def test_ask_first_shares_nothing_before_approval(demo):
    rid = demo.booked("ASK_FIRST")
    demo.drive_into_jam(rid)
    row = demo.board(rid)
    assert (row["status"], row["eta"], row["delayMinutes"], row["alert"]) == ("CONFIRMED", None, None, None)

    delay_id = demo.guest(rid)["consentPrompt"]["delayId"]
    answer = demo.call("guest", "POST", f"/delays/{delay_id}/consent-decision", approved=True).json()
    assert answer["dispatched"] and answer["deliveryStatus"] == "SENT"
    assert set(answer["payload"]) == {"reservationId", "newEta", "delayMinutes"}
    assert demo.board(rid)["alert"]


def test_demo_clock_stops_when_somebody_must_answer(demo):
    rid = demo.booked("ASK_FIRST")
    demo.until(lambda: demo.guest(rid)["departed"])
    demo.platform.world.traffic = "JAM"
    before = demo.platform.clock.now
    demo.call("guest", "POST", "/demo/advance", minutes=60)
    assert demo.guest(rid)["consentPrompt"]
    assert (demo.platform.clock.now - before).total_seconds() < 600


def test_ask_first_expires_after_three_minutes(demo):
    rid = demo.booked("ASK_FIRST")
    demo.drive_into_jam(rid, jam="HEAVY")
    delay_id = demo.guest(rid)["consentPrompt"]["delayId"]
    demo.minutes(3)
    assert demo.guest(rid)["consentPrompt"] is None
    late = demo.call("guest", "POST", f"/delays/{delay_id}/consent-decision", approved=True)
    assert late.status_code == 409
    assert demo.board(rid)["eta"] is None and demo.guest(rid)["sentToVenue"] == []


def test_declined_delay_is_not_asked_again(demo):
    rid = demo.booked("ASK_FIRST")
    demo.drive_into_jam(rid, jam="HEAVY")
    delay_id = demo.guest(rid)["consentPrompt"]["delayId"]
    demo.call("guest", "POST", f"/delays/{delay_id}/consent-decision", approved=False)
    demo.platform.world.traffic = "JAM"
    for _ in range(20):
        demo.minutes(1)
        assert demo.guest(rid)["consentPrompt"] is None
    assert demo.board(rid)["eta"] is None


def test_private_delay_stays_with_the_guest(demo):
    rid = demo.booked("PRIVATE")
    demo.drive_into_jam(rid)
    assert any("late" in m["message"] for m in demo.guest(rid)["messages"])
    demo.minutes(10)
    row = demo.board(rid)
    assert (row["status"], row["eta"], row["alert"]) == ("CONFIRMED", None, None)


def test_withdrawing_consent_clears_the_board_at_once(demo):
    rid = demo.booked("AUTO_SHARE")
    demo.drive_into_jam(rid)
    assert demo.board(rid)["eta"]
    demo.call("guest", "PATCH", f"/reservations/{rid}/consent", sharingMode="PRIVATE")
    demo.minutes(5)
    row = demo.board(rid)
    assert (row["status"], row["eta"], row["alert"]) == ("CONFIRMED", None, None)


def test_hold_fifteen_minutes(demo):
    rid = demo.booked("AUTO_SHARE")
    demo.drive_into_jam(rid, jam="HEAVY")
    answer = demo.call("staff", "PATCH", f"/reservations/{rid}/status", action="HOLD_15", newSlotId=None).json()
    assert answer == {"reservationId": rid, "status": "DELAY_HOLD", "updatedTime": "20:15"}
    assert demo.guest(rid)["messages"][0]["message"].startswith("Your table is held +15 min")
    demo.minutes(3)
    assert demo.guest(rid)["status"] == "DELAY_HOLD"


def test_new_slot_needs_the_guest_and_moves_seats_once(demo):
    rid = demo.booked("AUTO_SHARE", party=4)
    demo.drive_into_jam(rid)

    def seats():
        rows = demo.call("guest", "GET", "/businesses").json()["businesses"]
        moda = next(b for b in rows if b["businessId"] == "b-moda")["slots"]
        return {x["time"]: x["remainingCapacity"] for x in moda if x["time"] in ("20:00", "21:00")}

    before = seats()
    demo.call("staff", "PATCH", f"/reservations/{rid}/status", action="PROPOSE_SLOT", newSlotId="s-moda-2100")
    assert demo.guest(rid)["scheduledTime"] == "20:00" and demo.guest(rid)["proposal"] == {"time": "21:00"}
    demo.call("guest", "POST", f"/reservations/{rid}/proposal-answer", accepted=True)
    guest = demo.guest(rid)
    assert (guest["status"], guest["scheduledTime"]) == ("RESCHEDULED", "21:00")
    assert seats()["21:00"] == before["21:00"] - 4
    if "20:00" in before:
        assert seats()["20:00"] == before["20:00"] + 4


def test_table_is_released_only_after_the_grace_period(demo):
    rid = demo.booked("AUTO_SHARE")
    demo.drive_into_jam(rid)
    release = lambda: demo.call("staff", "PATCH", f"/reservations/{rid}/status", action="RELEASE")  # noqa: E731
    assert release().json()["code"] == "GRACE_ACTIVE"
    demo.until(lambda: demo.board(rid)["canRelease"])
    assert demo.platform.clock.now.strftime("%H:%M") == "20:10"
    assert release().json()["status"] == "CANCELLED"


def test_default_rule_applies_when_staff_do_not_answer(demo):
    rid = demo.booked("AUTO_SHARE")
    demo.drive_into_jam(rid)
    demo.minutes(5)
    assert demo.board(rid)["alert"]["graceRuleApplied"]
    assert any("kept until 20:10" in m["message"] for m in demo.guest(rid)["messages"])
