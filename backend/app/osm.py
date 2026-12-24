"""Real roads from OpenStreetMap, through the public OSRM routing server.

The server is free and needs no key. Its rules: one request per second at
most, a user agent that names the app, and visible attribution (on the map).
https://routing.openstreetmap.de/about.html
"""

import threading
import time
from collections.abc import Callable
from typing import Any

from .errors import ApiError
from .geometry import Point, locate
from .routing import Route, RouteProvider, RouteUnavailable, SimulatedMapsAdapter

PROFILES = {"DRIVE": "routed-car/route/v1/driving", "WALK": "routed-foot/route/v1/foot"}
# OSRM gives the time on empty roads. A normal evening in Istanbul is slower.
# This is an assumption of the demo, not a measurement.
EVERYDAY_TRAFFIC = 1.5
MAX_SNAP_M = 2000  # farther than this from any road means there is no route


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

    def fetch_route(self, origin: Point, dest: Point, mode: str) -> Route:
        if mode not in PROFILES:  # OSRM knows no metro timetable
            return self.estimate.fetch_route(origin, dest, mode)
        body = self._get(f"{self.base_url}/{PROFILES[mode]}/{origin[1]:.5f},{origin[0]:.5f};"
                         f"{dest[1]:.5f},{dest[0]:.5f}?overview=simplified&geometries=geojson")
        try:
            if body["code"] in ("NoRoute", "NoSegment") or any(w["distance"] > MAX_SNAP_M for w in body["waypoints"]):
                raise ApiError(400, "NO_ROUTE", "No route found. Check the start point or the transport mode.")
            best = body["routes"][0]
            minutes = best["duration"] / 60 * (EVERYDAY_TRAFFIC if mode == "DRIVE" else 1)
            line = tuple((lat, lon) for lon, lat in best["geometry"]["coordinates"])
        except (KeyError, IndexError, TypeError, ValueError):
            raise RouteUnavailable from None
        return Route(minutes, "CLEAR", 0, (origin, *line, dest), "OSM")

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
    """Asks the maps API once per trip. While the guest stays on the route, the
    rest of the trip is calculated from it, so the ETA can be updated every
    minute without a new request. Routes live in memory only, for an hour."""

    KEEP_S = 3600
    MAX_ROUTES = 50
    ON_ROUTE_KM = 0.05
    RETRY_AFTER_S = 30

    def __init__(self, provider: RouteProvider, now=time.monotonic):
        self.provider = provider
        self.now = now
        self._lock = threading.Lock()
        self._routes: dict[tuple, tuple[float, Route]] = {}
        self._down_until = 0.0

    def fetch_route(self, origin: Point, dest: Point, mode: str) -> Route:
        with self._lock:
            now = self.now()
            self._routes = {k: v for k, v in self._routes.items() if now - v[0] < self.KEEP_S}
            if known := self._known(origin, dest, mode):
                return known
            if now < self._down_until:
                raise RouteUnavailable  # do not make every screen wait for a dead server
            try:
                route = self.provider.fetch_route(origin, dest, mode)
            except RouteUnavailable:
                self._down_until = self.now() + self.RETRY_AFTER_S
                raise
            if len(self._routes) >= self.MAX_ROUTES:
                del self._routes[next(iter(self._routes))]
            self._routes[(origin, dest, mode)] = (now, route)
            return route

    def _known(self, origin: Point, dest: Point, mode: str) -> Route | None:
        if (origin, dest, mode) in self._routes:
            return self._routes[(origin, dest, mode)][1]
        for (_, to, by), (_, route) in reversed(self._routes.items()):
            if (to, by) == (dest, mode) and route.source == "OSM":
                off, done = locate(route.path, origin)
                if off <= self.ON_ROUTE_KM:
                    return route.after(done)
        return None
