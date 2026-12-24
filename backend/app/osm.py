"""Real roads from OpenStreetMap, through the public OSRM routing server.

The server is free and needs no key. Its rules: one request per second at
most, a user agent that names the app, and visible attribution (on the map).
https://routing.openstreetmap.de/about.html
"""

import math
import threading
import time
from collections.abc import Callable
from dataclasses import replace
from typing import Any

from .errors import ApiError
from .geometry import Path, Point, distance_km, locate, point_along
from .routing import Detour, Route, RouteProvider, RouteUnavailable, SimulatedMapsAdapter

PROFILES = {"DRIVE": "routed-car/route/v1/driving", "WALK": "routed-foot/route/v1/foot"}
# OSRM gives the time on empty roads. A normal evening in Istanbul is slower.
# This is an assumption of the demo, not a measurement.
EVERYDAY_TRAFFIC = 1.5
MAX_SNAP_M = 2000  # farther than this from any road means there is no route
# The bridges over the Bosphorus, with the driving direction towards Asia.
BRIDGES = [("the 15 July Bridge", (41.0455, 29.0345), 117), ("the Fatih Sultan Mehmet Bridge", (41.0912, 29.0613), 117)]
ON_BRIDGE_KM = 1.5  # route lines are simplified


GetJson = Callable[[str], tuple[int, Any]]  # url -> HTTP status and JSON body


def http_get_json(url: str) -> tuple[int, Any]:
    import httpx  # not needed when FlowSync runs in a web page

    try:
        response = httpx.get(url, timeout=4, headers={"User-Agent": "restaurant-route-demo/0.1"})
        return response.status_code, response.json()
    except (httpx.HTTPError, ValueError):
        raise RouteUnavailable from None


class OsmMapsAdapter(RouteProvider):
    def __init__(self, base_url: str = "https://routing.openstreetmap.de", get_json: GetJson = http_get_json,
                 pause: float = 1.0):
        self.base_url = base_url.rstrip("/")
        self.get_json = get_json
        self.pause = pause
        self.estimate = SimulatedMapsAdapter()
        self._lock = threading.Lock()
        self._next_call = 0.0

    def fetch_route(self, origin: Point, dest: Point, mode: str, detour: Detour | None = None) -> Route:
        if mode not in PROFILES:  # OSRM knows no metro timetable
            return self.estimate.fetch_route(origin, dest, mode)
        return replace(self._ask(origin, dest, mode, detour)[0], detour=detour)

    def fetch_alternative(self, origin: Point, dest: Point, mode: str) -> Route | None:
        """The second route that OSRM knows, or else the other bridge."""
        if mode != "DRIVE" or distance_km(origin, dest) < 2:
            return None
        usual, *others = self._ask(origin, dest, mode, None, "&alternatives=true")
        if others:
            spots = [point_along(others[0].path, i / 40) for i in range(1, 40)]
            apart = max(spots, key=lambda p: locate(usual.path, p)[0])
            return replace(others[0], detour=Detour("another road", apart))
        for used, (_, bridge, bearing) in enumerate(BRIDGES):
            off, share = locate(usual.path, bridge)
            if off <= ON_BRIDGE_KM and 0 < share < 1:
                name, other, bearing = BRIDGES[1 - used]
                if not self._heads(usual.path, share, bearing):
                    bearing += 180
                return self.fetch_route(origin, dest, mode, Detour(name, other, bearing))
        return None

    @staticmethod
    def _heads(path: Path, share: float, bearing: int) -> bool:
        a, b = point_along(path, max(0.0, share - 0.03)), point_along(path, min(1.0, share + 0.03))
        north, east = b[0] - a[0], (b[1] - a[1]) * math.cos(math.radians(a[0]))
        return north * math.cos(math.radians(bearing)) + east * math.sin(math.radians(bearing)) > 0

    def _ask(self, origin: Point, dest: Point, mode: str, detour: Detour | None, options: str = "") -> list[Route]:
        points = [origin, dest]
        if detour and not detour.passed:
            points.insert(1, detour.point)
            if detour.bearing is not None:
                options += f"&bearings=;{detour.bearing},45;"
        body = self._get(f"{self.base_url}/{PROFILES[mode]}/" + ";".join(f"{p[1]:.5f},{p[0]:.5f}" for p in points)
                         + f"?overview=simplified&geometries=geojson{options}")
        try:
            if body["code"] in ("NoRoute", "NoSegment") or any(w["distance"] > MAX_SNAP_M for w in body["waypoints"]):
                raise ApiError(400, "NO_ROUTE", "No route found. Check the start point or the transport mode.")
            slower = EVERYDAY_TRAFFIC if mode == "DRIVE" else 1
            routes = [Route(r["duration"] / 60 * slower, "CLEAR", 0,
                            (origin, *((lat, lon) for lon, lat in r["geometry"]["coordinates"]), dest), "OSM")
                      for r in body["routes"]]
        except (KeyError, IndexError, TypeError, ValueError):
            raise RouteUnavailable from None
        if not routes:
            raise RouteUnavailable
        return routes

    def _get(self, url: str) -> dict:
        with self._lock:
            time.sleep(max(0.0, self._next_call - time.monotonic()))
            try:
                status, body = self.get_json(url)
            finally:
                self._next_call = time.monotonic() + self.pause
        if not isinstance(body, dict) or (status != 200 and body.get("code") not in
                                          ("NoRoute", "NoSegment")):
            raise RouteUnavailable
        return {"waypoints": [], **body}


class RememberedRoutes(RouteProvider):
    """Limits the requests to the maps API. While a guest stays on the route,
    the rest of the trip is calculated from it, so the ETA can be updated often
    with at most one request a minute.

    A route begins where the guest is, so it is personal data. It is forgotten
    before it is 60 seconds old (NFR-03): on every call, and by the worker."""

    KEEP_S = 55
    MAX_ROUTES = 50
    ON_ROUTE_KM = 0.05
    RETRY_AFTER_S = 30

    def __init__(self, provider: RouteProvider, now=time.monotonic):
        self.provider = provider
        self.now = now
        self._lock = threading.Lock()
        self._routes: dict[tuple, tuple[float, Route]] = {}
        self._down_until = 0.0

    def forget_old(self):
        with self._lock:
            self._forget_old()

    def _forget_old(self):
        now = self.now()
        self._routes = {k: v for k, v in self._routes.items() if now - v[0] < self.KEEP_S}

    def fetch_route(self, origin: Point, dest: Point, mode: str, detour: Detour | None = None) -> Route:
        with self._lock:
            self._forget_old()
            trip = (dest, mode, detour and detour.name)
            return self._known(origin, trip) or self._ask(
                origin, trip, lambda: self.provider.fetch_route(origin, dest, mode, detour))

    def fetch_alternative(self, origin: Point, dest: Point, mode: str) -> Route | None:
        with self._lock:
            return self._ask(origin, (dest, mode), lambda: self.provider.fetch_alternative(origin, dest, mode))

    def _ask(self, origin: Point, trip: tuple, fetch) -> Route | None:
        if self.now() < self._down_until:
            raise RouteUnavailable  # do not make every screen wait for a dead server
        asked = self.now()
        try:
            route = fetch()
        except RouteUnavailable:
            self._down_until = self.now() + self.RETRY_AFTER_S
            raise
        if route:
            if len(self._routes) >= self.MAX_ROUTES:
                del self._routes[next(iter(self._routes))]
            self._routes[(origin, *trip[:2], route.detour and route.detour.name)] = (asked, route)
        return route

    def _known(self, origin: Point, trip: tuple) -> Route | None:
        if (origin, *trip) in self._routes:
            return self._routes[(origin, *trip)][1]
        for (_, *known), (_, route) in reversed(self._routes.items()):
            if tuple(known) == trip and route.source == "OSM":
                off, done = locate(route.path, origin)
                if off <= self.ON_ROUTE_KM:
                    return route.after(done)
        return None
