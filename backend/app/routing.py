"""Routing module. Adapter pattern: the rest of FlowSync knows RouteProvider,
never a specific maps API."""

import math
from abc import ABC, abstractmethod
from dataclasses import dataclass, replace
from datetime import datetime, timedelta

from .errors import ApiError
from .geometry import Path, Point, distance_km, path_after

VENUE_BUFFER_MIN = 5  # parking and walking in (UC-02, step 4)
ROAD_FACTOR = 1.35  # roads are longer than the straight line
SPEED_KMH = {"DRIVE": 28.0, "TRANSIT": 24.0, "WALK": 4.8}
TRAFFIC = {"CLEAR": 1.0, "HEAVY": 1.6, "JAM": 2.2}


class RouteUnavailable(Exception):
    """The maps API did not answer."""


@dataclass(frozen=True)
class Detour:
    """What makes an alternative route different: one spot it passes. It
    belongs to the guest's phone, which sends it along with its position."""

    name: str
    point: Point
    bearing: int | None = None  # the driving direction there, for a bridge
    passed: bool = False


@dataclass(frozen=True)
class Route:
    duration_min: float
    congestion: str
    traffic_delay_min: float
    path: Path = ()
    source: str = "ESTIMATE"  # or "OSM": real roads
    detour: Detour | None = None

    def after(self, share: float) -> "Route":
        """The rest of the route once `share` (0 to 1) of it is done."""
        return replace(self, duration_min=self.duration_min * (1 - share),
                       traffic_delay_min=self.traffic_delay_min * (1 - share), path=path_after(self.path, share))


@dataclass(frozen=True)
class Eta:
    eta: datetime
    departure: datetime
    duration_min: int
    confidence: str
    congestion: str
    traffic_delay_min: int


def parse_point(text: str) -> Point:
    try:
        lat, lon = (float(part) for part in text.split(","))
    except ValueError:
        lat = lon = math.nan
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise ApiError(400, "BAD_ORIGIN", "The start point must look like 41.04,29.00.")
    return lat, lon


def road_km(a: Point, b: Point) -> float:
    return distance_km(a, b) * ROAD_FACTOR


class RouteProvider(ABC):
    @abstractmethod
    def fetch_route(self, origin: Point, dest: Point, mode: str, detour: Detour | None = None) -> Route: ...

    def fetch_alternative(self, origin: Point, dest: Point, mode: str) -> Route | None:
        """Another road to the same place, if there is one (FR-13)."""
        return None


@dataclass
class World:
    """What the demo operator controls: the traffic and which services are
    down. The traffic is on the usual road; an alternative road is free."""

    traffic: str = "CLEAR"
    maps_down: bool = False
    gateway_down: bool = False


class SimulatedMapsAdapter(RouteProvider):
    """Stands in for the maps API when there is no internet, and in the tests:
    average speed over the straight line."""

    def fetch_route(self, origin: Point, dest: Point, mode: str, detour: Detour | None = None) -> Route:
        path = (origin, detour.point, dest) if detour and not detour.passed else (origin, dest)
        km = sum(road_km(a, b) for a, b in zip(path, path[1:]))
        return Route(km / SPEED_KMH[mode] * 60, "CLEAR", 0, path, detour=detour)

    def fetch_alternative(self, origin: Point, dest: Point, mode: str) -> Route | None:
        if mode != "DRIVE" or distance_km(origin, dest) < 2:
            return None
        aside = ((origin[0] + dest[0]) / 2 + (dest[1] - origin[1]) / 4,
                 (origin[1] + dest[1]) / 2 - (dest[0] - origin[0]) / 4)
        return self.fetch_route(origin, dest, mode, Detour("another road", aside))


class DemoConditions(RouteProvider):
    """Puts the operator's traffic and outages on top of a maps API. Only
    driving is affected by traffic."""

    def __init__(self, maps: RouteProvider, world: World):
        self.maps = maps
        self.world = world

    def fetch_route(self, origin: Point, dest: Point, mode: str, detour: Detour | None = None) -> Route:
        if self.world.maps_down:
            raise RouteUnavailable
        return self.with_traffic(self.maps.fetch_route(origin, dest, mode, detour), mode)

    def fetch_alternative(self, origin: Point, dest: Point, mode: str) -> Route | None:
        if self.world.maps_down:
            raise RouteUnavailable
        return self.maps.fetch_alternative(origin, dest, mode)

    def empty_road(self, origin: Point, dest: Point, mode: str) -> Route:
        """The road itself, whether or not the maps API answers."""
        try:
            return self.maps.fetch_route(origin, dest, mode)
        except RouteUnavailable:
            return SimulatedMapsAdapter().fetch_route(origin, dest, mode)

    def with_traffic(self, route: Route, mode: str) -> Route:
        level = self.world.traffic if mode == "DRIVE" and route.detour is None else "CLEAR"
        extra = route.duration_min * (TRAFFIC[level] - 1)
        return replace(route, duration_min=route.duration_min + extra, congestion=level, traffic_delay_min=extra)


class FallbackEtaEstimator(RouteProvider):
    """Historical average speed, used when the maps API is down (FR-06)."""

    def fetch_route(self, origin: Point, dest: Point, mode: str, detour: Detour | None = None) -> Route:
        return Route(road_km(origin, dest) / SPEED_KMH[mode] * 60 * 1.15, "UNKNOWN", 0)


class RoutingService:
    def __init__(self, provider: RouteProvider, fallback: RouteProvider):
        self.provider = provider
        self.fallback = fallback

    def calculate_eta(self, origin: Point, dest: Point, mode: str, now: datetime, target: datetime,
                      departed: bool, last_eta: datetime | None = None, detour: Detour | None = None) -> Eta:
        """`target` is the time the guest should arrive. A guest who has not
        left yet is expected to leave at the recommended time, or now if that
        time has passed. The coordinates are used here and then dropped."""
        if road_km(origin, dest) > 300:
            raise ApiError(400, "NO_ROUTE", "No route found. Check the start point or the transport mode.")
        try:
            route, confidence = self.provider.fetch_route(origin, dest, mode, detour), "HIGH"
        except RouteUnavailable:
            route, confidence = self.fallback.fetch_route(origin, dest, mode), "LOW"
        if target.date() > now.date():  # today's traffic says nothing about another day
            route = replace(route, duration_min=route.duration_min - route.traffic_delay_min, traffic_delay_min=0,
                            congestion="CLEAR")
        travel = timedelta(minutes=round(route.duration_min) + VENUE_BUFFER_MIN)
        departure = now if departed else max(now, target - travel)
        eta = departure + travel
        if confidence == "LOW" and last_eta and last_eta > now:
            eta = last_eta  # the last good estimate beats an average
        return Eta(eta.replace(second=0), departure.replace(second=0), round(route.duration_min), confidence,
                   route.congestion, round(route.traffic_delay_min))
