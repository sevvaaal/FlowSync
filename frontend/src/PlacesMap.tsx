import L from "leaflet";
import { useEffect, useRef } from "react";
import type { Point, Venue } from "./api";

const TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const CREDIT = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> | ' +
  '<a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noopener">Fix the map</a>';

type Props = { venues: Venue[]; start: { label: string; at: Point }; onChoose: (businessId: string) => void };

/** The numbers on the map are the numbers in the list. */
export function PlacesMap({ venues, start, onChoose }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const drawn = useRef<{ map: L.Map; pins: L.LayerGroup } | null>(null);
  const choose = useRef(onChoose);
  choose.current = onChoose;

  useEffect(() => {
    const map = L.map(box.current!, { scrollWheelZoom: false, zoomSnap: 0.25 }).setView([41.03, 29.0], 11);
    map.attributionControl.setPrefix(false);
    L.tileLayer(TILES, { maxZoom: 19, attribution: CREDIT }).addTo(map);
    drawn.current = { map, pins: L.layerGroup().addTo(map) };
    return () => {
      drawn.current = null;
      map.remove();
    };
  }, []);

  const shown = venues.map((v) => v.businessId).join() + start.label;
  useEffect(() => {
    const { map, pins } = drawn.current!;
    pins.clearLayers();
    L.circleMarker(start.at, { radius: 7, color: "#ffffff", weight: 2, fillColor: "#222222", fillOpacity: 1 }).addTo(pins);
    venues.forEach((v, i) => {
      // The list next to the map has the same choices, so the pins are not in the tab order.
      L.marker(v.position, { icon: L.divIcon({ className: "pin", html: String(i + 1), iconSize: [26, 26] }), keyboard: false,
        title: `${v.name}, ${v.address}` }).on("click", () => choose.current(v.businessId)).addTo(pins);
    });
    map.fitBounds(L.latLngBounds([start.at, ...venues.map((v) => v.position)]), { padding: [22, 22], maxZoom: 14, animate: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown]);

  return (
    <figure className="places">
      <div ref={box} className="map" role="group" aria-label="Map of the restaurants in the list" />
      <figcaption>The black dot is {start.label}.</figcaption>
    </figure>
  );
}
