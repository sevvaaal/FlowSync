import L from "leaflet";
import { useEffect, useRef } from "react";
import { useLive } from "./api";

type Point = [number, number];
type TripRoute = { path: Point[]; source: "OSM" | "ESTIMATE" };

const TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const CREDIT =
  '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>, ' +
  '<a href="https://routing.openstreetmap.de/about.html" target="_blank" rel="noopener">OSRM</a> | ' +
  '<a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noopener">Fix the map</a>';

/** The point after `share` (0 to 1) of the path, and the path up to it. */
function travelled(path: Point[], share: number): Point[] {
  const legs = path.slice(1).map((p, i) => L.latLng(path[i]).distanceTo(p));
  let left = legs.reduce((a, b) => a + b, 0) * share;
  for (let i = 0; i < legs.length; i++) {
    if (left < legs[i]) {
      const [a, b] = [path[i], path[i + 1]];
      const t = left / legs[i];
      return [...path.slice(0, i + 1), [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]];
    }
    left -= legs[i];
  }
  return path;
}

type Props = { tripId: string; token: string; progress: number; confidence: string };

/** The guest's own map. This view is never shown to the restaurant. */
export function RouteMap({ tripId, token, progress, confidence }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const drawn = useRef<{ done: L.Polyline; guest: L.CircleMarker } | null>(null);
  // The line stays the same during a trip; it is read again when the maps API comes back.
  const { data: route } = useLive<TripRoute>(`/reservations/${tripId}/route`, token, confidence === "HIGH" ? 1 : 0);

  useEffect(() => {
    if (!route || !box.current) return;
    const map = L.map(box.current, { scrollWheelZoom: false, zoomSnap: 0.25 });
    map.attributionControl.setPrefix(false);
    L.tileLayer(TILES, { maxZoom: 19, attribution: CREDIT }).addTo(map);
    const dashed = route.source === "ESTIMATE" ? "6 8" : undefined;
    L.polyline(route.path, { color: "#ffffff", weight: 9, opacity: 0.9 }).addTo(map);
    const line = L.polyline(route.path, { color: "#9c2f63", weight: 5, dashArray: dashed }).addTo(map);
    const done = L.polyline([], { color: "#222222", weight: 5 }).addTo(map);
    const dot = { radius: 8, color: "#222222", weight: 3, fillOpacity: 1 };
    L.circleMarker(route.path[route.path.length - 1], { ...dot, fillColor: "#fdfd96" }).addTo(map)
      .bindTooltip("Restaurant", { permanent: true, direction: "right", offset: [8, 0] });
    const guest = L.circleMarker(route.path[0], { ...dot, fillColor: "#f8c8dc" }).addTo(map);
    map.fitBounds(line.getBounds(), { padding: [26, 26] });
    drawn.current = { done, guest };
    return () => {
      drawn.current = null;
      map.remove();
    };
  }, [route]);

  useEffect(() => {
    if (!route || !drawn.current) return;
    const path = travelled(route.path, progress);
    drawn.current.done.setLatLngs(path);
    drawn.current.guest.setLatLng(path[path.length - 1]);
  }, [route, progress]);

  return (
    <>
      <div ref={box} className="map" role="group"
        aria-label={`Map of your route, ${Math.round(progress * 100)} percent done`} />
      {route?.source === "ESTIMATE" && <p className="hint">Straight-line estimate, not a real route.</p>}
    </>
  );
}
