"""Distances on a route line. Points are (latitude, longitude)."""

import math

Point = tuple[float, float]
Path = tuple[Point, ...]


def distance_km(a: Point, b: Point) -> float:
    lat1, lon1, lat2, lon2 = map(math.radians, (*a, *b))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    return 6371 * 2 * math.asin(math.sqrt(h))


def _split(path: Path, share: float) -> tuple[int, Point]:
    """The point after `share` (0 to 1) of the path, and the leg it is on."""
    legs = [distance_km(a, b) for a, b in zip(path, path[1:])]
    left = sum(legs) * share
    for i, leg in enumerate(legs):
        if left < leg:
            a, b = path[i], path[i + 1]
            return i, (a[0] + (b[0] - a[0]) * left / leg, a[1] + (b[1] - a[1]) * left / leg)
        left -= leg
    return len(legs) - 1, path[-1]


def point_along(path: Path, share: float) -> Point:
    return _split(path, share)[1]


def path_after(path: Path, share: float) -> Path:
    leg, point = _split(path, share)
    return (point, *path[leg + 1:])


def locate(path: Path, point: Point) -> tuple[float, float]:
    """How far `point` is from the path in km, and which share of the path
    (0 to 1) lies behind the nearest spot on it."""
    shrink = math.cos(math.radians(point[0]))
    best, best_done, done = math.inf, 0.0, 0.0
    for a, b in zip(path, path[1:]):
        leg = distance_km(a, b)
        ax, ay, bx, by = (a[1] - point[1]) * shrink, a[0] - point[0], (b[1] - point[1]) * shrink, b[0] - point[0]
        length = (bx - ax) ** 2 + (by - ay) ** 2
        t = min(1.0, max(0.0, -(ax * (bx - ax) + ay * (by - ay)) / length)) if length else 0.0
        off = distance_km(point, (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
        if off < best:
            best, best_done = off, done + leg * t
        done += leg
    return best, best_done / done if done else 1.0
