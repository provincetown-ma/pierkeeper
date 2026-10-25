import { useEffect, useRef, type RefObject } from "react";
import * as maplibregl from "maplibre-gl";
import { upsertSource } from "./harborLayers";

// A place on the harbor that can be chosen: a mooring, a dock spot, a kayak-rack slot — anything
// with a specific location. A place with `polygon` also draws its area (green when available,
// gray otherwise). A place with `count` shows its marker as a small pill with that text (for
// example "3/4" for a group of places) instead of a dot.
export type Place = {
  id: string;
  label: string;
  lng: number;
  lat: number;
  available: boolean;
  // selectable: whether a click chooses it (default: available). A group with nothing open is
  // gray but still selectable, so a person can look inside it.
  selectable?: boolean;
  count?: string;
  polygon?: GeoJSON.Polygon | GeoJSON.MultiPolygon;
};

export function isSelectable(p: Place): boolean {
  return p.selectable ?? p.available;
}

// The layer of the places' areas; the map's click order asks it which area was clicked.
export const PLACE_AREA_LAYER = "place-areas-fill";

// usePlaces draws the places a person can choose: a dot (or a count pill) per place, its area
// when it has one, the chosen one in the brand color and the taken ones gray. A dot is a button,
// so a keyboard and a screen reader reach it too; its click chooses the place (a taken one
// cannot be chosen). An area's click goes through the map's click order (HarborMap).
export function usePlaces(opts: {
  mapRef: RefObject<maplibregl.Map | null>;
  ready: boolean;
  places: Place[] | undefined;
  selectedId?: string;
  onSelect?: (id: string) => void;
  brand: string;
}) {
  const { mapRef, ready, places, selectedId, brand } = opts;
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const onSelectRef = useRef(opts.onSelect);
  onSelectRef.current = opts.onSelect;

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    if (!places) {
      for (const m of markersRef.current) m.remove();
      markersRef.current = [];
      return;
    }
    const areas = {
      type: "FeatureCollection",
      features: places
        .filter((p) => p.polygon)
        .map((p) => ({
          type: "Feature",
          geometry: p.polygon,
          properties: { id: p.id, available: p.available, chosen: p.id === selectedId },
        })),
    } as GeoJSON.FeatureCollection;
    upsertSource(map, "place-areas", areas);
    const areaColor: maplibregl.ExpressionSpecification = ["case", ["get", "chosen"], brand, ["get", "available"], "#16a34a", "#94a3b8"];
    if (!map.getLayer(PLACE_AREA_LAYER)) {
      map.addLayer({ id: PLACE_AREA_LAYER, type: "fill", source: "place-areas", paint: { "fill-color": areaColor, "fill-opacity": 0.2 } });
      map.addLayer({ id: "place-areas-line", type: "line", source: "place-areas", paint: { "line-color": areaColor, "line-width": 2 } });
    }
    for (const m of markersRef.current) m.remove();
    markersRef.current = places.map((p) => {
      const chosen = p.id === selectedId;
      const el = document.createElement("button");
      el.type = "button";
      const selectable = isSelectable(p);
      el.title = p.available ? p.label : selectable ? `${p.label} (none open)` : `${p.label} (taken)`;
      el.setAttribute("aria-label", el.title);
      const bg = chosen ? brand : p.available ? "#16a34a" : "#94a3b8";
      const cursor = selectable ? "pointer" : "not-allowed";
      if (p.count != null) {
        el.textContent = p.count;
        el.style.cssText = `padding:1px 6px;border-radius:9999px;border:2px solid white;box-shadow:0 1px 3px rgba(0,0,0,.4);cursor:${cursor};background:${bg};color:white;font:600 11px/16px system-ui,sans-serif;white-space:nowrap`;
      } else {
        el.style.cssText = `width:${chosen ? 22 : 16}px;height:${chosen ? 22 : 16}px;border-radius:9999px;border:2px solid white;box-shadow:0 1px 3px rgba(0,0,0,.4);cursor:${cursor};background:${bg}`;
      }
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (selectable) onSelectRef.current?.(p.id);
      });
      return new maplibregl.Marker({ element: el }).setLngLat([p.lng, p.lat]).addTo(map);
    });
  }, [mapRef, ready, places, selectedId, brand]);

  // Remove the dots on unmount (the map's own removal drops the area layers).
  useEffect(() => {
    return () => {
      for (const m of markersRef.current) m.remove();
      markersRef.current = [];
    };
  }, []);
}
