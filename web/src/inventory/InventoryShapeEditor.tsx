import { useCallback, useEffect, useRef, useState } from "react";
import type { InventoryNode } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { geo, type Geometry } from "../lib/geojson";
import { HarborMap } from "../map/HarborMap";
import { useMapData } from "../map/useMapData";
import { useMapEditor } from "../map/useMapEditor";
import { useEditorMap } from "../map/useEditorMap";
import { Button } from "../ui/Button";
import { multiPart, shapeKind as shapeOf, type ShapeKind } from "./admin";

type Shape = ShapeKind;
const KIND: Record<Shape, string> = { point: "inv-point", area: "inv-area" };

// InventoryShapeEditor places one inventory node on the map: a point for a unit, a point or an
// area for a group. It uses the shared Terra Draw controller (useMapEditor) with the node as
// its one feature. A drawn shape saves at once; a dragged shape saves with "Save shape".
// One button starts each shape: "Place a point", and for a group "Draw an area". A change of
// `placeToken` (the "GPS missing" flag in the tree) starts a point at once, so one click on the
// map finishes the work.
// A unit draws only points (a unit that already has an area may still drag it). An area with
// several parts is not loaded for dragging, because a save would keep only one part.
// The MapLibre drawing is the jsdom carve-out (convention #17); tests mock the editor.
export function InventoryShapeEditor({
  node,
  brand,
  onChanged,
  placeToken = 0,
}: {
  node: InventoryNode;
  brand: string;
  onChanged: () => void;
  // Each new value starts the placing of a point on this node.
  placeToken?: number;
}) {
  const flash = useFlash();
  const { data: mapData } = useMapData();
  const { mapRef, ready, onReady } = useEditorMap();
  const current = shapeOf(node.geom);
  const multi = multiPart(node.geom);
  const isUnit = node.kind === "unit";
  // The shape in drawing, or null when no drawing is in progress.
  const [drawing, setDrawing] = useState<Shape | null>(null);
  const sectionRef = useRef<HTMLElement>(null);

  // A different node starts fresh: no drawing in progress.
  useEffect(() => {
    setDrawing(null);
  }, [node.id]);

  const nodeId = node.id;
  const saveGeom = useCallback(
    async (geom: Geometry) => {
      await apiCall(() => api.PATCH("/admin/inventory/nodes/{id}", { params: { path: { id: nodeId } }, body: { geom: geo(geom) } }), {
        flash,
        success: "Shape saved.",
        onSuccess: onChanged,
      });
      setDrawing(null);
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

  const { startDraw } = editor;
  const draw = useCallback(
    (s: Shape) => {
      startDraw(KIND[s]);
      setDrawing(s);
    },
    [startDraw],
  );

  // The "GPS missing" flag asked to place this node: start a point as soon as the map is ready.
  // The effect that loads the node's shape runs first, so the drawing is not cleared.
  const placed = useRef(0);
  useEffect(() => {
    if (!ready || placeToken === 0 || placed.current === placeToken) return;
    placed.current = placeToken;
    draw("point");
    sectionRef.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [ready, placeToken, node.id, draw]);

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

  const pointLabel = current ? "Place a new point" : "Place a point";
  const areaLabel = current ? "Draw a new area" : "Draw an area";
  return (
    <section ref={sectionRef} aria-label="Map shape" className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-medium text-slate-700">Map shape</span>
        <span className="text-slate-500">{current === "point" ? "A point" : current === "area" ? "An area" : "No shape yet"}</span>
      </div>
      <HarborMap size="panel" height={256} data={mapData} brand={brand} admin label="Map shape editor" onReady={onReady} />
      {multi && !drawing && (
        <p className="rounded-sm border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">
          This area has several parts; draw a new area to replace it.
        </p>
      )}
      <p className={drawing ? "rounded-sm border border-sky-200 bg-sky-50 p-2 text-xs font-medium text-sky-900" : "text-xs text-slate-500"} role={drawing ? "status" : undefined}>
        {drawing
          ? drawing === "point"
            ? "Click the map where this place is. The point saves at once."
            : "Click the map to add each corner. Click the first corner again to finish. The area saves at once."
          : editor.target
            ? "Drag the shape, then save it."
            : current
              ? ""
              : isUnit
                ? "Place a point so the place shows on the map."
                : "Place a point, or draw an area, so the place shows on the map."}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="secondary" aria-pressed={drawing === "point"} onClick={() => draw("point")}>
          {pointLabel}
        </Button>
        {!isUnit && (
          <Button type="button" size="sm" variant="secondary" aria-pressed={drawing === "area"} onClick={() => draw("area")}>
            {areaLabel}
          </Button>
        )}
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
