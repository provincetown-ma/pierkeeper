import { TIDELINE_COLORS } from "../../src/tideline/tokens";

export type LatLngZoom = { centerLng: number; centerLat: number; zoom: number };

export const DEFAULT_LOCATION: LatLngZoom = { centerLng: -70.5, centerLat: 42.3, zoom: 8 };

/** Static stub for LocationPicker so mock bundles omit maplibre-gl. */
export function LocationPicker({
  value,
  onChange,
  height = 240,
}: {
  value: LatLngZoom;
  onChange: (v: LatLngZoom) => void;
  height?: number;
}) {
  return (
    <div
      aria-label="Harbor location map"
      className="relative flex flex-col items-center justify-center overflow-hidden rounded-lg border border-slate-200 text-xs text-slate-600"
      style={{ height, backgroundColor: TIDELINE_COLORS.shoal }}
    >
      <div className="mb-1 text-base" aria-hidden="true">📍</div>
      <div className="font-mono text-slate-800">
        {value.centerLat.toFixed(3)}, {value.centerLng.toFixed(3)} · z{value.zoom}
      </div>
      <button
        type="button"
        onClick={() => onChange({ centerLat: 42.052, centerLng: -70.186, zoom: 13 })}
        className="mt-2 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
      >
        Center on Provincetown
      </button>
    </div>
  );
}
