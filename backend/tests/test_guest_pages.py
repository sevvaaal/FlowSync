"""What the guest's pages need besides the bookings: the list, the plan before booking, and leaving."""


def moda(demo):
    return next(b for b in demo.call("guest", "GET", "/businesses").json()["businesses"] if b["businessId"] == "b-moda")


def test_the_list_has_15_restaurants_with_food_and_a_rough_time(demo):
    rows = demo.call("guest", "GET", "/businesses").json()["businesses"]
    assert len(rows) == 15 and all(b["food"] and len(b["position"]) == 2 for b in rows)
    before = moda(demo)["driveMinutes"]
    assert set(before) == {"Maslak", "Beşiktaş", "Ataşehir"}
    demo.platform.world.traffic = "JAM"
    assert moda(demo)["driveMinutes"]["Maslak"] > before["Maslak"]


def test_the_plan_before_booking_is_the_plan_of_the_booking(demo):
    body = {"slotId": "s-moda-2000", "origin": "41.1050,29.0250", "transportMode": "DRIVE"}
    plan = demo.call("guest", "POST", "/routes/plan", **body).json()
    trip = demo.guest(demo.booked())
    assert (plan["departureAt"], plan["durationMin"]) == (trip["departureAt"], trip["durationMin"])
    assert demo.call("staff", "POST", "/routes/plan", **body).status_code == 403


def test_the_guest_can_leave_shortly_before_the_reminder(demo):
    rid = demo.booked()
    assert demo.call("guest", "POST", f"/reservations/{rid}/depart").json()["code"] == "TOO_EARLY"
    demo.until(lambda: demo.guest(rid)["canDepart"])
    assert not demo.guest(rid)["reminded"]
    assert demo.call("guest", "POST", f"/reservations/{rid}/depart").status_code == 200
    trip = demo.guest(rid)
    assert trip["departed"] and not trip["canDepart"] and trip["currentEta"] < "20:00"


def test_new_bookings_start_with_the_chosen_sharing(demo):
    assert demo.call("guest", "GET", "/preferences").json() == {"sharingMode": "ASK_FIRST"}
    demo.call("guest", "PATCH", "/preferences", sharingMode="PRIVATE")
    assert demo.call("guest", "GET", "/preferences").json() == {"sharingMode": "PRIVATE"}


def test_next_event_stops_at_the_reminder(demo):
    rid = demo.booked()
    demo.client.post("/api/v1/demo/advance", json={"minutes": 120, "untilEvent": True})
    trip = demo.guest(rid)
    assert trip["reminded"] and not trip["departed"]


def test_every_restaurant_has_a_sample_account_and_an_evening(demo):
    venues = demo.client.get("/api/v1/demo/restaurants").json()
    for venue in venues:
        who = demo.client.post(f"/api/v1/demo/session/staff?business={venue['businessId']}").json()
        demo.tokens["host"] = who["token"]
        rows = demo.call("host", "GET", f"/businesses/{venue['businessId']}/dashboard").json()["bookings"]
        assert who["businessId"] == venue["businessId"] and rows
    demo.minutes(5 * 60)
    assert {b["status"] for b in demo.call("host", "GET", f"/businesses/{venue['businessId']}/dashboard").json()["bookings"]} == {"COMPLETED"}
