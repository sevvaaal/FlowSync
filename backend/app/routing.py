"""Routing module. Adapter pattern: the rest of FlowSync knows RouteProvider,
never a specific maps API."""

import math
from abc import ABC, abstractmethod
from dataclasses import dataclass
from datetime import datetime, timedelta

from .errors import ApiError

VENUE_BUFFER_MIN = 5  # parking and walking in (UC-02, step 4)
ROAD_FACTOR = 1.35  # roads are longer than the straight line
SPEED_KMH = {"DRIVE": 28.0, "TRANSIT": 24.0, "WALK": 4.8}
TRAFFIC = {"CLEAR": 1.0, "HEAVY": 1.4, "JAM": 2.0}

Point = tuple[float, float]


class RouteUnavailable(Exception):
    """The maps API did not answer."""


@dataclass(frozen=True)
class Route:
    duration_min: float
    congestion: str
    traffic_delay_min: float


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
    lat1, lon1, lat2, lon2 = map(math.radians, (*a, *b))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 6371 * 2 * math.asin(math.sqrt(h)) * ROAD_FACTOR


class RouteProvider(ABC):
    @abstractmethod
    def fetch_route(self, origin: Point, dest: Point, mode: str) -> Route: ...


@dataclass
class World:
    """What the demo operator controls: the traffic and which services are down."""

    traffic: str = "CLEAR"
    maps_down: bool = False
    gateway_down: bool = False


class SimulatedMapsAdapter(RouteProvider):
    """Stands in for the real maps API. Only driving is affected by traffic."""

    def __init__(self, world: World):
        self.world = world

    def fetch_route(self, origin: Point, dest: Point, mode: str) -> Route:
        if self.world.maps_down:
            raise RouteUnavailable
        return self.true_route(origin, dest, mode)

    def true_route(self, origin: Point, dest: Point, mode: str) -> Route:
        free_flow = road_km(origin, dest) / SPEED_KMH[mode] * 60
        level = self.world.traffic if mode == "DRIVE" else "CLEAR"
        duration = free_flow * TRAFFIC[level]
        return Route(duration, level, duration - free_flow)


class FallbackEtaEstimator(RouteProvider):
    """Historical average speed, used when the maps API is down (FR-06)."""

    def fetch_route(self, origin: Point, dest: Point, mode: str) -> Route:
        return Route(road_km(origin, dest) / SPEED_KMH[mode] * 60 * 1.15, "UNKNOWN", 0)


class RoutingService:
    def __init__(self, provider: RouteProvider, fallback: RouteProvider):
        self.provider = provider
        self.fallback = fallback

    def calculate_eta(self, origin: Point, dest: Point, mode: str, now: datetime, target: datetime,
                      departed: bool, last_eta: datetime | None = None) -> Eta:
        """`target` is the time the guest should arrive. A guest who has not
        left yet is expected to leave at the recommended time, or now if that
        time has passed. The coordinates are used here and then dropped."""
        if road_km(origin, dest) > 300:
            raise ApiError(400, "NO_ROUTE", "No route found. Check the start point or the transport mode.")
        try:
            route, confidence = self.provider.fetch_route(origin, dest, mode), "HIGH"
        except RouteUnavailable:
            route, confidence = self.fallback.fetch_route(origin, dest, mode), "LOW"
        travel = timedelta(minutes=round(route.duration_min) + VENUE_BUFFER_MIN)
        departure = now if departed else max(now, target - travel)
        eta = departure + travel
        if confidence == "LOW" and last_eta and last_eta > now:
            eta = last_eta  # the last good estimate beats an average
        return Eta(eta.replace(second=0), departure.replace(second=0), round(route.duration_min), confidence,
                   route.congestion, round(route.traffic_delay_min))
