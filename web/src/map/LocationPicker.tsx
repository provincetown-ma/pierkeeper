import { useRef } from "react";
import { HarborMap } from "./HarborMap";

export type LatLngZoom = { centerLng: number; centerLat: number; zoom: number };

// Sensible default start view (New England coast) for a brand-new municipality.
export const DEFAULT_LOCATION: LatLngZoom = { centerLng: -70.5, centerLat: 42.3, zoom: 8 };

// LocationPicker is a small map whose CENTER is the harbor location: pan/zoom so the
// pin sits over the harbor; the current center + zoom are reported after every move. It is the
// apex (platform console) map: there is no municipality yet, so it draws no harbor
// (HarborMap layers "none"). The map is created once, so it never snaps back to the start view.
export function LocationPicker({
  value,
  onChange,
  height = 320,
}: {
  value: LatLngZoom;
  onChange: (v: LatLngZoom) => void;
  height?: number;
}) {
  const initial = useRef(value); // initial center/zoom, captured once
  return (
    <HarborMap
      size="panel"
      layers="none"
      brand="#0f172a"
      height={height}
      start={{ center: [initial.current.centerLng, initial.current.centerLat], zoom: initial.current.zoom }}
      onViewChange={(v) => onChange({ centerLng: v.lng, centerLat: v.lat, zoom: v.zoom })}
      label="Harbor location map"
    >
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
    </HarborMap>
  );
}
