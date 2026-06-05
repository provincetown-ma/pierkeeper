import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import { TerraDraw, TerraDrawPolygonMode, TerraDrawPointMode } from "terra-draw";
import { TerraDrawMapLibreGLAdapter } from "terra-draw-maplibre-gl-adapter";
import { osmStyle, addSatelliteToggle } from "./basemap";

type Geom = Record<string, unknown>;
export type EditorSpot = { label: string; geom: Geom };
type Center = { lng: number; lat: number; zoom: number };

// PermitMapEditor is a single-mode (remount on mode change) spatial editor:
//  - "area": draw ONE marker or zone for the permit type (replaces on redraw).
//  - "spots": click to place individual selectable spots, each labeled in a side list.
// It owns its map + Terra Draw and reports changes up via onAreaChange / onSpotsChange.
export function PermitMapEditor({
  mode,
  center,
  brand,
  initialArea,
  initialSpots,
  onAreaChange,
  onSpotsChange,
}: {
  mode: "area" | "spots";
  center: Center;
  brand: string;
  initialArea: Geom | null;
  initialSpots: EditorSpot[];
  onAreaChange: (geom: Geom | null) => void;
  onSpotsChange: (spots: EditorSpot[]) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const drawRef = useRef<TerraDraw | null>(null);
  const modeRef = useRef(mode);
  modeRef.current = mode;

  // Spots are owned here: feature id (fid) ↔ label. Geometry lives in Terra Draw.
  const [spots, setSpots] = useState<{ fid: string; label: string; geom: Geom }[]>([]);
  const onSpotsChangeRef = useRef(onSpotsChange);
  onSpotsChangeRef.current = onSpotsChange;
  const onAreaChangeRef = useRef(onAreaChange);
  onAreaChangeRef.current = onAreaChange;

  // Report spots up whenever the set changes.
  useEffect(() => {
    if (mode === "spots") onSpotsChangeRef.current(spots.map((s) => ({ label: s.label, geom: s.geom })));
  }, [spots, mode]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: osmStyle,
      center: [center.lng, center.lat],
      zoom: center.zoom,
    });
    map.addControl(new maplibregl.NavigationControl({}), "top-right");
    mapRef.current = map;
    map.on("load", () => {
      addSatelliteToggle(map);
      const draw = new TerraDraw({
        adapter: new TerraDrawMapLibreGLAdapter({ map }),
        modes: [new TerraDrawPolygonMode(), new TerraDrawPointMode()],
      });
      draw.start();
      drawRef.current = draw;

      // Load existing geometry for editing.
      if (modeRef.current === "area" && initialArea) {
        draw.addFeatures([{ type: "Feature", geometry: initialArea as never, properties: { mode: geomMode(initialArea) } } as never]);
      } else if (modeRef.current === "spots" && initialSpots.length) {
        draw.addFeatures(initialSpots.map((s) => ({ type: "Feature", geometry: s.geom as never, properties: { mode: "point" } })) as never);
        const snap = draw.getSnapshot();
        const pts = snap.filter((f) => (f.geometry as { type: string }).type === "Point");
        setSpots(initialSpots.map((s, i) => ({ fid: String(pts[i]?.id ?? i), label: s.label, geom: s.geom })));
      }

      draw.setMode(modeRef.current === "spots" ? "point" : "point");

      draw.on("finish", (id) => {
        const d = drawRef.current;
        if (!d) return;
        const f = d.getSnapshot().find((x) => String(x.id) === String(id));
        if (!f) return;
        if (modeRef.current === "area") {
          // keep only the newest shape
          const others = d.getSnapshot()
            .filter((x) => String(x.id) !== String(id))
            .map((x) => x.id)
            .filter((fid): fid is string | number => fid != null);
          if (others.length) d.removeFeatures(others);
          onAreaChangeRef.current(f.geometry as unknown as Geom);
        } else {
          const fid = String(id);
          setSpots((prev) => [...prev, { fid, label: `Spot ${prev.length + 1}`, geom: f.geometry as unknown as Geom }]);
        }
      });
    });
    return () => {
      drawRef.current?.stop();
      map.remove();
      mapRef.current = null;
      drawRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function drawMarker() {
    drawRef.current?.setMode("point");
  }
  function drawZone() {
    drawRef.current?.setMode("polygon");
  }
  function clearArea() {
    const d = drawRef.current;
    if (d) d.clear();
    onAreaChangeRef.current(null);
  }
  function removeSpot(fid: string) {
    drawRef.current?.removeFeatures([fid]);
    setSpots((prev) => prev.filter((s) => s.fid !== fid));
  }
  function relabelSpot(fid: string, label: string) {
    setSpots((prev) => prev.map((s) => (s.fid === fid ? { ...s, label } : s)));
  }

  return (
    <div className="space-y-2">
      {mode === "area" ? (
        <div className="flex gap-2 text-xs">
          <button type="button" onClick={drawMarker} className="rounded border px-2 py-1" style={{ color: brand, borderColor: brand }}>Drop marker</button>
          <button type="button" onClick={drawZone} className="rounded border px-2 py-1" style={{ color: brand, borderColor: brand }}>Draw zone</button>
          <button type="button" onClick={clearArea} className="rounded border px-2 py-1 text-slate-500">Clear</button>
          <span className="text-slate-400 self-center">Drop a marker or draw a zone — the latest replaces the previous.</span>
        </div>
      ) : (
        <p className="text-xs text-slate-500">Click the map to place a spot; label each below.</p>
      )}
      <div ref={containerRef} style={{ height: 320 }} className="w-full rounded border" />
      {mode === "spots" && (
        <ul className="divide-y rounded border bg-white text-sm">
          {spots.map((s) => (
            <li key={s.fid} className="flex items-center gap-2 px-2 py-1.5">
              <input
                className="flex-1 min-w-0 bg-transparent outline-none"
                value={s.label}
                onChange={(e) => relabelSpot(s.fid, e.target.value)}
              />
              <button type="button" onClick={() => removeSpot(s.fid)} className="text-red-600 text-xs hover:underline shrink-0">remove</button>
            </li>
          ))}
          {spots.length === 0 && <li className="px-2 py-1.5 text-slate-400 text-xs">No spots yet — click the map.</li>}
        </ul>
      )}
    </div>
  );
}

function geomMode(g: Geom): string {
  return (g as { type?: string }).type === "Point" ? "point" : "polygon";
}
