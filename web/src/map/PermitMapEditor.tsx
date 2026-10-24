import { useEffect, useRef } from "react";
import type { Geometry } from "../lib/geojson";
import { useBaseMap } from "./useBaseMap";
import { startView } from "./startView";
import { renderHarborLayers } from "./harborLayers";
import { useMapEditor } from "./useMapEditor";
import type { MapData } from "./useMapData";

type Geom = Record<string, unknown>;

// The two shapes an area permit type can have. Both are drafts (keepOnlyLatest): a new shape
// replaces the earlier one and stays on the map, and dragging it reports the change at once.
const MARKER = "area-marker";
const ZONE = "area-zone";

// PermitMapEditor draws ONE marker or zone for an "area" permit type, over the harbor. It uses
// the shared drawing controller (useMapEditor) and reports changes through onAreaChange; the
// permit-type form saves them. (The places an inventory type sells are built in the
// inventory, not here.) The MapLibre drawing is the jsdom carve-out (convention #17).
export function PermitMapEditor({
  data,
  brand,
  initialArea,
  onAreaChange,
}: {
  data: MapData | null;
  brand: string;
  initialArea: Geom | null;
  onAreaChange: (geom: Geom | null) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const initialRef = useRef(initialArea);
  const start = data ? startView(data.settings, pointOf(initialRef.current)) : null;
  const { mapRef, ready } = useBaseMap({ containerRef, start, compact: true });
  const onAreaChangeRef = useRef(onAreaChange);
  onAreaChangeRef.current = onAreaChange;

  const report = (g: Geometry) => {
    onAreaChangeRef.current(g as unknown as Geom);
    return Promise.resolve();
  };
  const editor = useMapEditor({
    mapRef,
    ready,
    brand,
    features: {
      [MARKER]: { kind: MARKER, geometry: "point", keepOnlyLatest: true, onCreate: report, onUpdate: (_id, g) => report(g) },
      [ZONE]: { kind: ZONE, geometry: "polygon", keepOnlyLatest: true, onCreate: report, onUpdate: (_id, g) => report(g) },
    },
  });

  // The harbor under the area.
  useEffect(() => {
    if (ready && mapRef.current && data) renderHarborLayers(mapRef.current, data, brand);
  }, [ready, mapRef, data, brand]);

  // Load the saved area once, ready to drag; then draw markers by default.
  const { startEdit, startDraw } = editor;
  useEffect(() => {
    if (!ready) return;
    const g = initialRef.current;
    if (g) startEdit(isPoint(g) ? MARKER : ZONE, "area", g as unknown as Geometry);
    else startDraw(MARKER);
  }, [ready, startEdit, startDraw]);

  function clearArea() {
    editor.clear();
    onAreaChangeRef.current(null);
  }

  return (
    <div className="space-y-2">
      <div className="flex gap-2 text-xs">
        <button type="button" onClick={() => editor.startDraw(MARKER)} className="rounded border px-2 py-1" style={{ color: brand, borderColor: brand }}>Drop marker</button>
        <button type="button" onClick={() => editor.startDraw(ZONE)} className="rounded border px-2 py-1" style={{ color: brand, borderColor: brand }}>Draw zone</button>
        <button type="button" onClick={clearArea} className="rounded border px-2 py-1 text-slate-500">Clear</button>
        <span className="text-slate-400 self-center">Drop a marker or draw a zone — the latest replaces the previous. Drag it to move it.</span>
      </div>
      {data ? (
        <div ref={containerRef} style={{ height: 320 }} className="w-full overflow-hidden rounded-lg border" />
      ) : (
        <p className="text-sm text-slate-500">Loading the harbor map…</p>
      )}
    </div>
  );
}

function isPoint(g: Geom): boolean {
  return (g as { type?: string }).type === "Point";
}

// pointOf: where the map starts for a saved marker (a zone starts at the harbor's view).
function pointOf(g: Geom | null): { lng: number; lat: number } | null {
  if (!g || !isPoint(g)) return null;
  const c = (g as { coordinates?: number[] }).coordinates;
  return c && c.length >= 2 ? { lng: c[0], lat: c[1] } : null;
}
