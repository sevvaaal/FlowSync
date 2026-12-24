"""The OpenStreetMap connection, without using the internet."""

import asyncio
import time
from dataclasses import replace

import pytest
from fastapi.testclient import TestClient

from app.errors import ApiError
from app.geometry import locate, path_after, point_along
from app.main import create_app
from app.osm import OsmMapsAdapter, RememberedRoutes
from app.platform import Platform
from app.routing import Route, RouteUnavailable
from tests.conftest import Demo

HOME, BRIDGE, VENUE = (41.105, 29.025), (41.045, 29.034), (40.981, 29.026)
ANSWER = {"code": "Ok", "waypoints": [{"distance": 5}, {"distance": 8}], "routes": [
    {"duration": 1200, "geometry": {"coordinates": [[p[1], p[0]] for p in (HOME, BRIDGE, VENUE)]}}]}


class Server:
    """A stand-in for the routing server that records what it was asked."""

    def __init__(self, status=200, body=None):
        self.status, self.body, self.asked = status, ANSWER if body is None else body, []

    def __call__(self, url: str):
        self.asked.append(url)
        return self.status, self.body

    def adapter(self):
        return OsmMapsAdapter("https://maps.test", self, pause=0)


def test_route_is_read_from_the_server():
    server = Server()
    route = server.adapter().fetch_route(HOME, VENUE, "DRIVE")
    assert server.asked[0].startswith(
        "https://maps.test/routed-car/route/v1/driving/29.02500,41.10500;29.02600,40.98100?")
    assert (route.duration_min, route.source) == (30, "OSM")  # 20 min on empty roads
    assert BRIDGE in route.path and (route.path[0], route.path[-1]) == (HOME, VENUE)
    assert server.adapter().fetch_route(HOME, VENUE, "WALK").duration_min == 20


def test_an_unreachable_server_counts_as_an_outage():
    with pytest.raises(RouteUnavailable):
        OsmMapsAdapter("http://127.0.0.1:9").fetch_route(HOME, VENUE, "DRIVE")


def test_metro_is_an_estimate():
    server = Server()
    assert server.adapter().fetch_route(HOME, VENUE, "TRANSIT").source == "ESTIMATE"
    assert server.asked == []


@pytest.mark.parametrize("status, body", [(503, {}), (429, {"message": "slow down"}), (200, {"code": "Ok"}),
                                          (200, []), (200, {"code": "Ok", "routes": []})])
def test_a_broken_answer_counts_as_an_outage(status, body):
    with pytest.raises(RouteUnavailable):
        Server(status, body).adapter().fetch_route(HOME, VENUE, "DRIVE")


@pytest.mark.parametrize("status, body", [(400, {"code": "NoRoute"}),
                                          (200, {**ANSWER, "waypoints": [{"distance": 90000}, {"distance": 1}]})])
def test_no_road_is_the_guests_mistake(status, body):
    with pytest.raises(ApiError) as error:
        Server(status, body).adapter().fetch_route(HOME, VENUE, "DRIVE")
    assert error.value.body["code"] == "NO_ROUTE"


def test_one_request_while_the_guest_stays_on_the_route():
    server = Server()
    maps = RememberedRoutes(server.adapter())
    whole = maps.fetch_route(HOME, VENUE, "DRIVE")
    for share in (0.1, 0.5, 0.9, 1.0):
        rest = maps.fetch_route(point_along(whole.path, share), VENUE, "DRIVE")
        assert rest.duration_min == pytest.approx(whole.duration_min * (1 - share), abs=0.05)
    assert len(server.asked) == 1
    maps.fetch_route((41.06, 28.98), VENUE, "DRIVE")  # took another road
    assert len(server.asked) == 2


def test_a_dead_server_is_not_asked_again_at_once():
    clock, server = [100.0], Server(503, {})
    maps = RememberedRoutes(server.adapter(), now=lambda: clock[0])
    for _ in range(3):
        with pytest.raises(RouteUnavailable):
            maps.fetch_route(HOME, VENUE, "DRIVE")
    assert len(server.asked) == 1
    clock[0] += 31
    server.status, server.body = 200, ANSWER
    assert maps.fetch_route(HOME, VENUE, "DRIVE").source == "OSM"


def test_geometry():
    path = (HOME, BRIDGE, VENUE)
    for share in (0, 0.3, 0.7, 1):
        off, done = locate(path, point_along(path, share))
        assert off < 0.02 and done == pytest.approx(share, abs=0.002)
    assert path_after(path, 0) == path
    assert locate(path, (41.045, 29.10))[0] > 4


def osm_demo(tmp_path, clock_start, server):
    platform = Platform(str(tmp_path / "osm.db"), start=clock_start, maps=RememberedRoutes(server.adapter()))
    return Demo(TestClient(create_app(platform)), platform)


@pytest.fixture
def start(demo):
    return demo.platform.clock.now


def test_a_whole_trip_on_real_roads(tmp_path, start):
    server = Server()
    demo = osm_demo(tmp_path, start, server)
    asked = len(server.asked)
    rid = demo.booked("AUTO_SHARE")
    route = demo.call("guest", "GET", f"/reservations/{rid}/route").json()
    assert route["source"] == "OSM" and list(BRIDGE) in route["path"]
    assert demo.guest(rid)["departureAt"] == "19:25"
    demo.drive_into_jam(rid)
    demo.until(lambda: demo.guest(rid)["status"] == "COMPLETED")
    # One request for the trip, two to look for another road during the delay.
    assert len(server.asked) <= asked + 3 * len([m for m in demo.guest(rid)["messages"] if "late" in m["message"]])


def test_guest_positions_are_forgotten_within_a_minute():
    clock, server = [100.0], Server()
    maps = RememberedRoutes(server.adapter(), now=lambda: clock[0])
    maps.fetch_route(HOME, VENUE, "DRIVE")
    maps.fetch_alternative(HOME, VENUE, "DRIVE")
    clock[0] += 54
    maps.fetch_route(HOME, VENUE, "DRIVE")  # reading does not extend the time
    maps.forget_old()
    assert maps._routes
    clock[0] += 5
    maps.forget_old()
    assert maps._routes == {}


def test_the_worker_forgets_positions_while_the_clock_is_paused(tmp_path, start):
    demo = osm_demo(tmp_path, start, Server())
    maps = demo.platform.maps
    assert maps._routes
    maps.now = lambda: time.monotonic() + 60

    async def run():
        worker = asyncio.create_task(demo.platform.run_worker())
        await asyncio.sleep(0.2)
        worker.cancel()

    asyncio.run(run())
    assert maps._routes == {}


def test_the_other_bridge_is_the_alternative():
    server = Server()
    route = server.adapter().fetch_alternative(HOME, VENUE, "DRIVE")
    assert "alternatives=true" in server.asked[0]
    assert ";29.06130,41.09120;" in server.asked[1] and "bearings=;117,45;" in server.asked[1]
    assert route.detour.name == "the Fatih Sultan Mehmet Bridge"
    server.adapter().fetch_route(BRIDGE, VENUE, "DRIVE", replace(route.detour, passed=True))
    assert server.asked[2].count(";") == 1  # the bridge is behind the guest
    back = {**ANSWER, "routes": [{"duration": 1200, "geometry": {"coordinates": [
        [p[1], p[0]] for p in (VENUE, BRIDGE, HOME)]}}]}
    server = Server(body=back)
    server.adapter().fetch_alternative(VENUE, HOME, "DRIVE")
    assert "bearings=;297,45;" in server.asked[1]


def test_a_second_route_from_the_server_comes_first():
    around = (41.04, 29.10)
    second = {"duration": 1500, "geometry": {"coordinates": [[p[1], p[0]] for p in (HOME, around, VENUE)]}}
    server = Server(body={**ANSWER, "routes": [*ANSWER["routes"], second]})
    route = server.adapter().fetch_alternative(HOME, VENUE, "DRIVE")
    assert len(server.asked) == 1 and around in route.path
    assert abs(route.detour.point[1] - 29.10) < 0.02
    assert server.adapter().fetch_alternative(HOME, VENUE, "WALK") is None


def test_only_the_guest_sees_the_route(demo):
    rid = demo.booked("AUTO_SHARE")
    assert demo.call("staff", "GET", f"/reservations/{rid}/route").status_code == 403
    assert demo.call(None, "GET", f"/reservations/{rid}/route").status_code == 401


def test_booking_works_when_the_real_maps_are_down(tmp_path, start):
    demo = osm_demo(tmp_path, start, Server(503, {}))
    rid = demo.booked()
    assert demo.guest(rid)["etaConfidence"] == "LOW"
    assert demo.call("guest", "GET", f"/reservations/{rid}/route").json()["source"] == "ESTIMATE"
