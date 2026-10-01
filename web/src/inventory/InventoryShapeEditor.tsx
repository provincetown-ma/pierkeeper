import { useCallback, useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import type { InventoryNode } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { geo, type Geometry } from "../lib/geojson";
import { osmStyle, addSatelliteToggle } from "../map/basemap";
import { renderHarborLayers } from "../map/MapView";
import { useMapData } from "../map/useMapData";
import { useMapEditor } from "../map/useMapEditor";
import { Button } from "../ui/Button";
import { multiPart, shapeKind as shapeOf, type ShapeKind } from "./admin";

type Shape = ShapeKind;
const KIND: Record<Shape, string> = { point: "inv-point", area: "inv-area" };

// InventoryShapeEditor places one inventory node on the map: a point for a unit, a point or an
// area for a group. It uses the shared Terra Draw controller (useMapEditor) with the node as
// its one feature. A drawn shape saves at once; a dragged shape saves with "Save shape".
// A unit draws only points (a unit that already has an area may still drag it). An area with
// several parts is not loaded for dragging, because a save would keep only one part.
// The MapLibre drawing is the jsdom carve-out (convention #17); tests mock the editor.
export function InventoryShapeEditor({ node, brand, onChanged }: { node: InventoryNode; brand: string; onChanged: () => void }) {
  const flash = useFlash();
  const { data: mapData } = useMapData();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const current = shapeOf(node.geom);
  const multi = multiPart(node.geom);
  const isUnit = node.kind === "unit";
  const [shape, setShape] = useState<Shape>(current ?? "point");
  const [drawing, setDrawing] = useState(false);

  // A different node starts fresh: its own shape kind, and no drawing in progress.
  useEffect(() => {
    setShape(shapeOf(node.geom) ?? "point");
    setDrawing(false);
    // Only a change of node resets; node.geom is read for the new node.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [node.id]);

  // A unit draws points only. The shape to draw for a group follows the toggle.
  const drawShape: Shape = isUnit ? "point" : shape;

  const nodeId = node.id;
  const saveGeom = useCallback(
    async (geom: Geometry) => {
      await apiCall(() => api.PATCH("/admin/inventory/nodes/{id}", { params: { path: { id: nodeId } }, body: { geom: geo(geom) } }), {
        flash,
        success: "Shape saved.",
        onSuccess: onChanged,
      });
      setDrawing(false);
    },
    [nodeId, flash, onChanged],
  );

  const editor = useMapEditor({
    mapRef,
    ready,
    brand,
    features: {
      [KIND.point]: { kind: KIND.point, geometry: "point", onCreate: saveGeom, onUpdate: (_id, g) => saveGeom(g) },
      [KIND.area]: { kind: KIND.area, geometry: "polygon", onCreate: saveGeom, onUpdate: (_id, g) => saveGeom(g) },
    },
  });

  // Create the map ONCE, when the harbor data is in (recreating it resets the view).
  const dataReady = mapData != null;
  useEffect(() => {
    if (!containerRef.current || mapRef.current || !dataReady || !mapData) return;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: osmStyle,
      center: [mapData.settings.centerLng ?? -70.5, mapData.settings.centerLat ?? 42.3],
      zoom: mapData.settings.defaultZoom ?? 14,
    });
    mapRef.current = map;
    map.on("load", () => {
      addSatelliteToggle(map);
      renderHarborLayers(map, mapData, brand);
      setReady(true);
    });
    return () => {
      map.remove();
      mapRef.current = null;
    };
    // The map is built once; brand and data are read at load time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataReady]);

  // Show the selected node's shape, ready to drag, and move the map to it.
  const geomKey = JSON.stringify(node.geom ?? null);
  const { startEdit, exitEdit } = editor;
  useEffect(() => {
    if (!ready) return;
    const s = shapeOf(node.geom);
    if (node.geom && s && !multiPart(node.geom)) {
      startEdit(KIND[s], node.id, node.geom as unknown as Geometry);
    } else {
      exitEdit();
    }
    if (node.markerPoint && node.markerPoint.length >= 2) {
      mapRef.current?.jumpTo({ center: [node.markerPoint[0], node.markerPoint[1]] });
    }
    // geomKey stands for node.geom.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, node.id, geomKey, startEdit, exitEdit]);

  function draw() {
    editor.startDraw(KIND[drawShape]);
    setDrawing(true);
  }

  // saveShape saves the dragged shape, then loads it again so it stays on the map (the
  // reload does not restart editing when the geometry did not change).
  async function saveShape() {
    const t = editor.target;
    const g = editor.draggedGeometry();
    const ok = await editor.saveDragged();
    if (ok && t && g) startEdit(t.kind, t.id, g);
  }

  async function removeShape() {
    await apiCall(() => api.PATCH("/admin/inventory/nodes/{id}", { params: { path: { id: nodeId } }, body: { clearGeom: true } }), {
      flash,
      success: "Shape removed.",
      onSuccess: onChanged,
    });
  }

  const drawLabel = drawShape === "point" ? (current ? "Draw a new point" : "Draw a point") : current ? "Draw a new area" : "Draw an area";
  return (
    <section aria-label="Map shape" className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium text-slate-700">Map shape</span>
        <span className="text-slate-500">{current === "point" ? "A point" : current === "area" ? "An area" : "No shape yet"}</span>
        {!isUnit && (
          <label className="ml-auto flex items-center gap-1 text-xs text-slate-600">
            Shape
            <select aria-label="Shape" className="rounded border border-slate-300 px-1 py-0.5" value={shape} onChange={(e) => setShape(e.target.value as Shape)}>
              <option value="point">Point</option>
              <option value="area">Area</option>
            </select>
          </label>
        )}
      </div>
      <div ref={containerRef} className="h-64 w-full rounded-lg border bg-slate-100" />
      {multi && !drawing && (
        <p className="rounded border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">
          This area has several parts; draw a new area to replace it.
        </p>
      )}
      <p className="text-xs text-slate-500">
        {drawing
          ? drawShape === "point"
            ? "Click the map to place the point."
            : "Click the map to add corners. Click the first corner to finish."
          : editor.target
            ? "Drag the shape, then save it."
            : current
              ? ""
              : "Draw a shape so the place shows on the map."}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="secondary" onClick={draw}>
          {drawLabel}
        </Button>
        {editor.target && !drawing && (
          <Button type="button" size="sm" onClick={() => void saveShape()}>
            Save shape
          </Button>
        )}
        {current && (
          <Button type="button" size="sm" variant="secondary" onClick={() => void removeShape()}>
            Remove shape
          </Button>
        )}
      </div>
    </section>
  );
}
