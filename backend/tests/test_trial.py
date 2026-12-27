"""The trial on the first page: it must reach its question by itself and never get stuck."""

import pytest


class Visitor:
    def __init__(self, demo, *roles):
        self.demo, self.p = demo, demo.platform
        for role in roles:
            demo.tokens[role] = demo.client.post(f"/api/v1/demo/trial/{role}").json()["token"]
        self.rid = self.p.trial.reservation_id

    def run(self, minutes=150):
        """What the worker does, without waiting: the clock runs while nobody has to answer."""
        for i in range(minutes * 2):
            self.p.trial.done or self.p.trial.act()
            if self.p.trial.done or not self.p.trial.speed:
                return i / 2
            self.p.step()
        raise AssertionError("the trial never stopped")


def test_guest_gets_the_question_within_a_minute(demo):
    v = Visitor(demo, "guest")
    assert not demo.guest(v.rid)["departed"]
    minutes = v.run()
    trip = demo.guest(v.rid)
    assert trip["status"] == "OVERDUE" and trip["consentPrompt"] and trip["routeOffer"] is None
    assert minutes * 60 / 30 < 30  # real seconds at the slow speed
    assert demo.board(v.rid)["eta"] is None


@pytest.mark.parametrize("approved, end", [(True, "held"), (False, "not told")])
def test_guest_alone_reaches_the_end(demo, approved, end):
    v = Visitor(demo, "guest")
    v.run()
    demo.call("guest", "POST", f"/delays/{demo.guest(v.rid)['consentPrompt']['delayId']}/consent-decision", approved=approved)
    v.run()
    trip = demo.guest(v.rid)
    assert v.p.trial.done and trip["status"] == "COMPLETED"
    assert any("held +30" in m["message"] for m in trip["messages"]) == (end == "held")


def test_restaurant_alone_gets_an_alert(demo):
    v = Visitor(demo, "staff")
    v.run()
    row = demo.board(v.rid)
    assert row["alert"] and row["delayMinutes"] > 10
    demo.call("staff", "PATCH", f"/reservations/{v.rid}/status", action="PROPOSE_SLOT", newSlotId=row["freeSlots"][1]["slotId"])
    v.run()
    assert v.p.trial.done and demo.board(v.rid)["status"] == "COMPLETED"


def test_two_visitors_play_the_same_evening(demo):
    v = Visitor(demo, "guest", "staff")
    v.run()
    demo.call("guest", "POST", f"/delays/{demo.guest(v.rid)['consentPrompt']['delayId']}/consent-decision", approved=True)
    v.run()
    assert demo.board(v.rid)["alert"] and not v.p.trial.done  # waits for the person at the restaurant
    demo.call("staff", "PATCH", f"/reservations/{v.rid}/status", action="HOLD_30")
    v.run()
    assert v.p.trial.done


def test_cancelling_ends_it_and_the_next_trial_is_new(demo):
    v = Visitor(demo, "guest")
    demo.call("guest", "POST", f"/reservations/{v.rid}/cancel")
    v.run()
    assert v.p.trial.done
    assert Visitor(demo, "guest").rid != v.rid


def test_the_demo_controls_end_the_trial(demo):
    v = Visitor(demo, "guest")
    demo.client.patch("/api/v1/demo/state", json={"speed": 60})
    assert v.p.trial is None and v.p.speed == 60


def test_the_clock_runs_by_itself(demo):
    import time
    with demo.client as client:
        v = Visitor(demo, "guest")
        before = v.p.clock.now
        time.sleep(1.8)
        assert v.p.clock.now > before
        v.p.trial = None
        v.p.speed = 0
        assert client.get("/api/v1/demo/state").json()["trial"] is False
