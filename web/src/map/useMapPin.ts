import { useEffect, useRef, type RefObject } from "react";
import * as maplibregl from "maplibre-gl";
import { circlePolygon } from "../lib/circle";
import { trailingThrottle } from "../lib/throttle";
import { upsertSource } from "./harborLayers";

// MapPin is the ONE pin a map can show: a point, an optional swing circle (radiusM, meters),
// a color from `valid` (green / red / the brand while unknown), and whether it drags.
// Set hideMarker to true when another controller (Terra Draw) renders the point marker.
export type MapPin = {
  lng: number;
  lat: number;
  radiusM?: number | null;
  valid?: boolean | null;
  draggable?: boolean;
  hideMarker?: boolean;
};

// pinColor: green when valid, red when invalid, the brand while unknown.
export function pinColor(valid: boolean | null | undefined, brand: string): string {
  if (valid === true) return "#16a34a";
  if (valid === false) return "#dc2626";
  return brand;
}

// recolorMarker repaints a default MapLibre marker in place (a new marker would end a drag). The
// marker SVG carries its color as a `fill` on an inner element (a <g> in MapLibre 5, a <path>
// before), so the element whose fill is the old color gets the new one.
export function recolorMarker(el: HTMLElement, from: string, to: string) {
  if (from === to) return;
  el.querySelectorAll("svg [fill]").forEach((n) => {
    if (n.getAttribute("fill")?.toLowerCase() === from.toLowerCase()) n.setAttribute("fill", to);
  });
}

// The source and layers of the swing circle.
export const PIN_CIRCLE = "pin-circle";

// useMapPin keeps the pin and its swing circle on the map. While the pin is dragged the circle
// redraws every frame (from the last known radius), onPinMove is called throttled (120 ms) so
// the caller can check the place live, and once more with the exact position on drop. onDrag
// is called every frame too (the depth readout follows the pin: a marker drag sends no map
// mousemove). Callbacks are read through refs, so a new callback never recreates the pin.
export function useMapPin(opts: {
  mapRef: RefObject<maplibregl.Map | null>;
  ready: boolean;
  pin: MapPin | null | undefined;
  brand: string;
  onPinMove?: (lng: number, lat: number) => void;
  onDrag?: (lng: number, lat: number) => void;
}) {
  const { mapRef, ready, pin, brand } = opts;
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const markerDraggableRef = useRef(false);
  // The color the marker is drawn in now, so a new color can replace it.
  const markerColorRef = useRef("");
  const throttleRef = useRef<{ cancel: () => void } | null>(null);
  // True while the pointer moves the pin: the props must not move it back mid-drag.
  const draggingRef = useRef(false);
  const radiusRef = useRef<number | null | undefined>(pin?.radiusM);
  radiusRef.current = pin?.radiusM;
  const onPinMoveRef = useRef(opts.onPinMove);
  onPinMoveRef.current = opts.onPinMove;
  const onDragRef = useRef(opts.onDrag);
  onDragRef.current = opts.onDrag;

  const lng = pin?.lng;
  const lat = pin?.lat;
  const radiusM = pin?.radiusM ?? null;
  const valid = pin?.valid ?? null;
  const draggable = pin?.draggable ?? true;
  const hideMarker = pin?.hideMarker === true;
  const shown = pin != null;

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const color = pinColor(valid, brand);

    // A pin whose draggability changed or marker visibility toggled is recreated or removed.
    if (markerRef.current && (!shown || hideMarker || markerDraggableRef.current !== draggable)) {
      throttleRef.current?.cancel();
      throttleRef.current = null;
      markerRef.current.remove();
      markerRef.current = null;
    }
    if (shown && !hideMarker && lng != null && lat != null) {
      let m = markerRef.current;
      if (!m) {
        m = new maplibregl.Marker({ draggable, color }).setLngLat([lng, lat]).addTo(map);
        markerDraggableRef.current = draggable;
        markerColorRef.current = color;
        if (draggable) {
          const throttled = trailingThrottle((x: number, y: number) => onPinMoveRef.current?.(x, y), 120);
          throttleRef.current = throttled;
          const marker = m;
          m.on("dragstart", () => {
            draggingRef.current = true;
          });
          m.on("drag", () => {
            const ll = marker.getLngLat();
            const r = radiusRef.current;
            const circle = r ? circlePolygon(ll.lng, ll.lat, r) : null;
            upsertSource(map, PIN_CIRCLE, { type: "FeatureCollection", features: circle ? [circle] : [] });
            throttled(ll.lng, ll.lat);
            onDragRef.current?.(ll.lng, ll.lat);
          });
          m.on("dragend", () => {
            draggingRef.current = false;
            const ll = marker.getLngLat();
            onPinMoveRef.current?.(ll.lng, ll.lat); // the exact position
          });
        }
        markerRef.current = m;
      } else {
        if (!draggingRef.current) m.setLngLat([lng, lat]);
        recolorMarker(m.getElement(), markerColorRef.current, color);
        markerColorRef.current = color;
      }
    }

    // The swing circle, from the props (the drag handler above redraws it between props).
    const circle = shown && lng != null && lat != null && radiusM ? circlePolygon(lng, lat, radiusM) : null;
    upsertSource(map, PIN_CIRCLE, { type: "FeatureCollection", features: circle ? [circle] : [] });
    if (!map.getLayer(`${PIN_CIRCLE}-fill`))
      map.addLayer({ id: `${PIN_CIRCLE}-fill`, type: "fill", source: PIN_CIRCLE, paint: { "fill-color": color, "fill-opacity": 0.15 } });
    else map.setPaintProperty(`${PIN_CIRCLE}-fill`, "fill-color", color);
    if (!map.getLayer(`${PIN_CIRCLE}-line`))
      map.addLayer({ id: `${PIN_CIRCLE}-line`, type: "line", source: PIN_CIRCLE, paint: { "line-color": color, "line-width": 2 } });
    else map.setPaintProperty(`${PIN_CIRCLE}-line`, "line-color", color);
  }, [mapRef, ready, shown, hideMarker, lng, lat, radiusM, valid, draggable, brand]);

  // Remove the pin on unmount (the map's own removal drops the circle).
  useEffect(() => {
    return () => {
      throttleRef.current?.cancel();
      throttleRef.current = null;
      markerRef.current?.remove();
      markerRef.current = null;
    };
  }, []);
}
