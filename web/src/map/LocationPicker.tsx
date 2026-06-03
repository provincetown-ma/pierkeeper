import { useEffect, useRef } from "react";
import maplibregl from "maplibre-gl";
import { osmStyle, addSatelliteToggle } from "./basemap";

export type LatLngZoom = { centerLng: number; centerLat: number; zoom: number };

// Sensible default start view (New England coast) for a brand-new municipality.
export const DEFAULT_LOCATION: LatLngZoom = { centerLng: -70.5, centerLat: 42.3, zoom: 8 };

// LocationPicker is a small map whose CENTER is the harbor location: pan/zoom so the
// pin sits over the harbor; the current center + zoom are reported on every moveend.
// The map is created once (never recreated) so it never snaps back to the start view.
export function LocationPicker({
  value,
  onChange,
  height = 320,
}: {
  value: LatLngZoom;
  onChange: (v: LatLngZoom) => void;
  height?: number;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const initial = useRef(value); // initial center/zoom, captured once

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: osmStyle,
      center: [initial.current.centerLng, initial.current.centerLat],
      zoom: initial.current.zoom,
    });
    map.addControl(new maplibregl.NavigationControl({}), "top-right");
    map.on("load", () => addSatelliteToggle(map));
    map.on("moveend", () => {
      const c = map.getCenter();
      onChangeRef.current({ centerLng: c.lng, centerLat: c.lat, zoom: map.getZoom() });
    });
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
    // create once
  }, []);

  return (
    <div style={{ position: "relative", height }}>
      <div ref={containerRef} style={{ position: "absolute", inset: 0, borderRadius: 8, overflow: "hidden" }} />
      {/* Fixed center pin = the saved harbor center (tip points at map center). */}
      <div
        style={{
          position: "absolute",
          left: "50%",
          top: "50%",
          transform: "translate(-50%,-100%)",
          pointerEvents: "none",
          fontSize: 28,
          lineHeight: 1,
        }}
      >
        📍
      </div>
    </div>
  );
}
