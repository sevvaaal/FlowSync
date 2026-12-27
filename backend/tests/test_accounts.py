"""Accounts and roles (FR-01, FR-02)."""

from app.seed import DEMO_PASSWORD


def sign_in(demo, email, password=DEMO_PASSWORD):
    return demo.call(None, "POST", "/auth/login", email=email, password=password)


def test_sign_out_ends_only_this_session(demo):
    demo.tokens["phone"] = sign_in(demo, "guest@flowsync.test").json()["token"]
    demo.tokens["laptop"] = sign_in(demo, " Guest@flowsync.test ").json()["token"]
    assert demo.call("phone", "POST", "/auth/logout").status_code == 200
    assert demo.call("phone", "GET", "/reservations").status_code == 401
    assert demo.call("phone", "POST", "/auth/logout").status_code == 401
    assert demo.call("laptop", "GET", "/reservations").status_code == 200


def test_wrong_password_and_unknown_account_look_the_same(demo):
    wrong, unknown = sign_in(demo, "guest@flowsync.test", "not-this-one"), sign_in(demo, "nobody@flowsync.test")
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json() == unknown.json()


def test_a_new_guest_books_and_sees_only_their_own_trips(demo):
    first = demo.booked()
    new = demo.call(None, "POST", "/auth/register", fullName="New Guest", email="new@flowsync.test",
                    password="long-enough").json()
    assert (new["role"], new["businessId"]) == ("GUEST", None)
    demo.tokens["guest"] = new["token"]
    assert demo.call("guest", "GET", "/reservations").json()["reservations"] == []
    assert demo.call("guest", "GET", f"/reservations/{first}").status_code == 403
    second = demo.booked()
    assert [r["id"] for r in demo.call("guest", "GET", "/reservations").json()["reservations"]] == [second]
    assert demo.board(second)["guestName"] == "New Guest"


def test_each_restaurant_signs_in_to_its_own_list(demo):
    demo.booked()
    other = sign_in(demo, "staff2@flowsync.test").json()
    assert other["businessId"] == "b-karakoy"
    demo.tokens["other"] = other["token"]
    assert demo.call("other", "GET", "/businesses/b-karakoy/dashboard").json()["bookings"][0]["guestName"] == "Can B."
    assert demo.call("other", "GET", "/businesses/b-moda/dashboard").status_code == 403


def test_a_token_ends_with_the_account(demo):
    demo.tokens["new"] = demo.call(None, "POST", "/auth/register", fullName="New Guest", email="new@flowsync.test",
                                   password="long-enough").json()["token"]
    demo.call(None, "POST", "/demo/reset")
    assert demo.call("new", "GET", "/reservations").status_code == 401
