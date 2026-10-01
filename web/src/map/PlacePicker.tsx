import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import { osmStyle, addSatelliteToggle } from "./basemap";
import { renderHarborLayers } from "./MapView";
import type { MapData } from "./useMapData";
import { circlePolygon } from "../lib/circle";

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

function isSelectable(p: Place): boolean {
  return p.selectable ?? p.available;
}

// PlacePicker is the ONE embedded map for choosing where something goes. Two ways to choose,
// either or both:
//   places + onSelect     — click an existing place (a mooring, a spot). Taken places show gray
//                           and cannot be chosen.
//   allowNew + onNewPoint — click the map to put a NEW one there (a new mooring); the pin can be
//                           dragged. With `radiusM` it draws the swing circle, colored by `valid`.
// It draws the harbor's own layers (fields, restricted areas, moorings), so the choice is made
// against the real harbor. The caller keeps the choice; a keyboard user uses the caller's list.
// MapLibre rendering is the jsdom carve-out (convention #17): tests mock maplibre-gl.
export function PlacePicker({
  mapData,
  brand,
  places = [],
  selectedId,
  onSelect,
  allowNew = false,
  newPoint,
  onNewPoint,
  radiusM,
  valid,
  height = 320,
  center: startCenter,
}: {
  mapData: MapData;
  brand: string;
  places?: Place[];
  selectedId?: string;
  onSelect?: (id: string) => void;
  allowNew?: boolean;
  newPoint?: { lng: number; lat: number } | null;
  onNewPoint?: (lng: number, lat: number) => void;
  radiusM?: number | null;
  valid?: boolean | null;
  height?: number;
  // center: where the map starts when nothing is chosen (else the harbor's center).
  center?: { lng: number; lat: number } | null;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const pinRef = useRef<maplibregl.Marker | null>(null);
  const [loaded, setLoaded] = useState(false);
  // Handlers read through refs, so the map is created ONCE (recreating it resets the view).
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onNewRef = useRef(onNewPoint);
  onNewRef.current = onNewPoint;
  const allowNewRef = useRef(allowNew);
  allowNewRef.current = allowNew;
  // The click on an area selects its place. The handler is added once, when the area layer
  // first exists, and reads the live places through a ref.
  const placesRef = useRef(places);
  placesRef.current = places;
  const areaClickRef = useRef(false);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const sel = places.find((p) => p.id === selectedId);
    const center: [number, number] = newPoint
      ? [newPoint.lng, newPoint.lat]
      : sel
        ? [sel.lng, sel.lat]
        : startCenter
          ? [startCenter.lng, startCenter.lat]
          : [mapData.settings.centerLng ?? -70.5, mapData.settings.centerLat ?? 42.3];
    const map = new maplibregl.Map({ container: containerRef.current, style: osmStyle, center, zoom: mapData.settings.defaultZoom ?? 15 });
    map.addControl(new maplibregl.NavigationControl({}), "top-right");
    mapRef.current = map;
    map.on("load", () => {
      addSatelliteToggle(map);
      renderHarborLayers(map, mapData, brand);
      setLoaded(true);
    });
    map.on("click", (e) => {
      if (!allowNewRef.current) return;
      // A click on a selectable area chooses that place (its own handler); it is not a new pin.
      if (map.getLayer("place-areas-fill")) {
        const hit = map.queryRenderedFeatures(e.point, { layers: ["place-areas-fill"] })[0];
        const p = placesRef.current.find((x) => x.id === hit?.properties?.id);
        if (p && isSelectable(p)) return;
      }
      onNewRef.current?.(e.lngLat.lng, e.lngLat.lat);
    });
    return () => {
      map.remove();
      mapRef.current = null;
      markersRef.current = [];
      pinRef.current = null;
      areaClickRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The places, redrawn when they or the choice change.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loaded) return;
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
    const areaSrc = map.getSource("place-areas") as maplibregl.GeoJSONSource | undefined;
    if (areaSrc) areaSrc.setData(areas);
    else map.addSource("place-areas", { type: "geojson", data: areas });
    const areaColor: maplibregl.ExpressionSpecification = ["case", ["get", "chosen"], brand, ["get", "available"], "#16a34a", "#94a3b8"];
    if (!map.getLayer("place-areas-fill")) {
      map.addLayer({ id: "place-areas-fill", type: "fill", source: "place-areas", paint: { "fill-color": areaColor, "fill-opacity": 0.2 } });
      map.addLayer({ id: "place-areas-line", type: "line", source: "place-areas", paint: { "line-color": areaColor, "line-width": 2 } });
    }
    if (!areaClickRef.current) {
      areaClickRef.current = true;
      map.on("click", "place-areas-fill", (e) => {
        const id = e.features?.[0]?.properties?.id as string | undefined;
        const p = placesRef.current.find((x) => x.id === id);
        if (p && isSelectable(p)) onSelectRef.current?.(p.id);
      });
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
  }, [places, selectedId, loaded, brand]);

  // The new-place pin and its swing circle.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !loaded) return;
    if (!newPoint) {
      pinRef.current?.remove();
      pinRef.current = null;
    } else if (!pinRef.current) {
      const pin = new maplibregl.Marker({ color: brand, draggable: true }).setLngLat([newPoint.lng, newPoint.lat]).addTo(map);
      pin.on("dragend", () => {
        const ll = pin.getLngLat();
        onNewRef.current?.(ll.lng, ll.lat);
      });
      pinRef.current = pin;
    } else {
      pinRef.current.setLngLat([newPoint.lng, newPoint.lat]);
    }
    const color = valid == null ? brand : valid ? "#16a34a" : "#dc2626";
    const circle = newPoint && radiusM ? circlePolygon(newPoint.lng, newPoint.lat, radiusM) : null;
    const fc = { type: "FeatureCollection", features: circle ? [circle] : [] } as GeoJSON.FeatureCollection;
    const src = map.getSource("place-circle") as maplibregl.GeoJSONSource | undefined;
    if (src) src.setData(fc);
    else map.addSource("place-circle", { type: "geojson", data: fc });
    if (!map.getLayer("place-circle-fill")) {
      map.addLayer({ id: "place-circle-fill", type: "fill", source: "place-circle", paint: { "fill-color": color, "fill-opacity": 0.15 } });
      map.addLayer({ id: "place-circle-line", type: "line", source: "place-circle", paint: { "line-color": color, "line-width": 2 } });
    } else {
      map.setPaintProperty("place-circle-fill", "fill-color", color);
      map.setPaintProperty("place-circle-line", "line-color", color);
    }
  }, [newPoint, radiusM, valid, loaded, brand]);

  return (
    <div
      ref={containerRef}
      className={`w-full overflow-hidden rounded-lg border ${allowNew ? "cursor-crosshair" : ""}`}
      style={{ height }}
      aria-label={allowNew ? "Map: click where the new one goes" : "Map: click a place to choose it"}
    />
  );
}
