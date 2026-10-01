import { useEffect, useRef } from "react";
import maplibregl from "maplibre-gl";
import { TerraDraw, TerraDrawPolygonMode, TerraDrawPointMode } from "terra-draw";
import { TerraDrawMapLibreGLAdapter } from "terra-draw-maplibre-gl-adapter";
import { osmStyle, addSatelliteToggle } from "./basemap";

type Geom = Record<string, unknown>;
type Center = { lng: number; lat: number; zoom: number };

// PermitMapEditor draws ONE marker or zone for an "area" permit type (a redraw replaces it).
// It owns its map + Terra Draw and reports changes up via onAreaChange. (The places an
// inventory type sells are built in the inventory, not here.)
export function PermitMapEditor({
  center,
  brand,
  initialArea,
  onAreaChange,
}: {
  center: Center;
  brand: string;
  initialArea: Geom | null;
  onAreaChange: (geom: Geom | null) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const drawRef = useRef<TerraDraw | null>(null);
  const onAreaChangeRef = useRef(onAreaChange);
  onAreaChangeRef.current = onAreaChange;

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
      if (initialArea) {
        draw.addFeatures([{ type: "Feature", geometry: initialArea as never, properties: { mode: geomMode(initialArea) } } as never]);
      }

      draw.setMode("point");

      draw.on("finish", (id) => {
        const d = drawRef.current;
        if (!d) return;
        const f = d.getSnapshot().find((x) => String(x.id) === String(id));
        if (!f) return;
        // keep only the newest shape
        const others = d.getSnapshot()
          .filter((x) => String(x.id) !== String(id))
          .map((x) => x.id)
          .filter((fid): fid is string | number => fid != null);
        if (others.length) d.removeFeatures(others);
        onAreaChangeRef.current(f.geometry as unknown as Geom);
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

  return (
    <div className="space-y-2">
      <div className="flex gap-2 text-xs">
        <button type="button" onClick={drawMarker} className="rounded border px-2 py-1" style={{ color: brand, borderColor: brand }}>Drop marker</button>
        <button type="button" onClick={drawZone} className="rounded border px-2 py-1" style={{ color: brand, borderColor: brand }}>Draw zone</button>
        <button type="button" onClick={clearArea} className="rounded border px-2 py-1 text-slate-500">Clear</button>
        <span className="text-slate-400 self-center">Drop a marker or draw a zone — the latest replaces the previous.</span>
      </div>
      <div ref={containerRef} style={{ height: 320 }} className="w-full rounded border" />
    </div>
  );
}

function geomMode(g: Geom): string {
  return (g as { type?: string }).type === "Point" ? "point" : "polygon";
}
