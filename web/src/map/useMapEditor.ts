import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import type * as maplibregl from "maplibre-gl";
import { TerraDraw, TerraDrawPolygonMode, TerraDrawPointMode, TerraDrawSelectMode } from "terra-draw";
import { TerraDrawMapLibreGLAdapter } from "terra-draw-maplibre-gl-adapter";
import type { Geometry, Point } from "../lib/geojson";
import { firstRing, ringToText, parseRingText, pointToText, parsePointText } from "./geomText";
import { selectModeOptions } from "./featureStyles";

export type EditableFeature = {
  kind: string;
  geometry: "polygon" | "point";
  onCreate: (geom: Geometry) => Promise<void>; // draw-finish → POST
  onUpdate: (id: string, geom: Geometry) => Promise<void>; // edit → PUT
  onChange?: (id: string, geom: Geometry) => void; // live select-mode drag frame
  // keepOnlyLatest: for a draft the page saves with its own form (the area of a permit type).
  // A finished shape stays on the map and removes every earlier shape, and each drag of the
  // shape being edited reports at once through onUpdate.
  keepOnlyLatest?: boolean;
};

export type EditTarget = { kind: string; id: string } | null;

// useMapEditor owns ALL Terra Draw behavior in one place (instance, per-geometry select
// flags, gestures, draw-finish / select-finish callbacks, live lat/long mirror, and the
// draw→create / edit→update / exit flow). Per-feature code is just the `features` config
// (geometry + onCreate/onUpdate closures). The page owns map creation (HarborMap, with
// useEditorMap) and passes the map ref + a `ready` flag.
export function useMapEditor(opts: {
  mapRef: RefObject<maplibregl.Map | null>;
  ready: boolean;
  brand: string;
  features: Record<string, EditableFeature>;
}) {
  const { mapRef, ready, brand } = opts;
  const drawRef = useRef<TerraDraw | null>(null);
  const editFeatureIdRef = useRef<string | null>(null);
  const activeKindRef = useRef<string | null>(null); // the kind being DRAWN (draw-finish dispatch)
  const syncingGeomRef = useRef(false);

  const [coordText, setCoordText] = useState("");
  const coordTextRef = useRef(coordText);
  coordTextRef.current = coordText;

  const [target, setTarget] = useState<EditTarget>(null);
  const targetRef = useRef<EditTarget>(null);
  targetRef.current = target;

  // Live config + brand for the map handlers (map built once; handlers read via refs).
  const featuresRef = useRef(opts.features);
  featuresRef.current = opts.features;
  const brandRef = useRef(brand);
  brandRef.current = brand;

  const syncCoordText = useCallback((geom: { type: string; coordinates: unknown }) => {
    if (geom.type === "Polygon") {
      setCoordText(ringToText(firstRing(geom)));
    } else if (geom.type === "Point") {
      setCoordText(pointToText(geom as Point));
    }
  }, []);

  // Build Terra Draw once the page's map is ready. Keyed on `ready` so it isn't rebuilt.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || drawRef.current) return;
    const draw = new TerraDraw({
      adapter: new TerraDrawMapLibreGLAdapter({ map }),
      modes: [
        new TerraDrawPolygonMode(),
        new TerraDrawPointMode(),
        // Brand color + per-geometry flags come from featureStyles; cast to Terra Draw's
        // strict option types at this seam (the helpers are loosely typed by design).
        new TerraDrawSelectMode(selectModeOptions(brandRef.current) as never),
      ],
    });
    draw.start();
    draw.setMode("point");
    // `finish` fires for (1) a NEW shape completed in a drawing mode → save via the active
    // kind's onCreate, then clear (or keep only the latest for drafts); (2) ANY select-mode
    // drag finish → keep the feature selected, sync coordText, and report via onUpdate.
    draw.on("finish", (id, context) => {
      if (context.mode === "select") {
        const t = targetRef.current;
        const feat = t ? featuresRef.current[t.kind] : undefined;
        const f = draw.getSnapshot().find((x) => String(x.id) === editFeatureIdRef.current);
        if (t && feat && f) {
          const geom = f.geometry as unknown as Geometry;
          syncCoordText(geom as unknown as { type: string; coordinates: unknown });
          void feat.onUpdate(t.id, geom);
        }
        return;
      }
      const f = draw.getSnapshot().find((x) => x.id === id);
      const kind = activeKindRef.current;
      const feat = kind ? featuresRef.current[kind] : undefined;
      if (f && feat) void feat.onCreate(f.geometry as unknown as Geometry);
      if (feat?.keepOnlyLatest) {
        const others = draw
          .getSnapshot()
          .map((x) => x.id)
          .filter((fid): fid is string | number => fid != null && String(fid) !== String(id));
        if (others.length) draw.removeFeatures(others);
      } else {
        draw.clear();
      }
    });
    // Mirror live select-mode edits into coordText and report live drag frames via onChange.
    draw.on("change", (ids) => {
      if (syncingGeomRef.current || draw.getMode() !== "select") return;
      const fid = editFeatureIdRef.current;
      if (!fid || !ids.map(String).includes(fid)) return;
      const f = draw.getSnapshot().find((x) => String(x.id) === fid);
      if (!f) return;
      const geom = f.geometry as unknown as Geometry;
      syncCoordText(geom as unknown as { type: string; coordinates: unknown });
      const t = targetRef.current;
      const feat = t ? featuresRef.current[t.kind] : undefined;
      if (t && feat?.onChange) feat.onChange(t.id, geom);
    });
    drawRef.current = draw;
    return () => {
      draw.stop();
      drawRef.current = null;
    };
  }, [ready, mapRef, syncCoordText]);

  // Start drawing a new feature of `kind` (clears any active edit first).
  const startDraw = useCallback((kind: string) => {
    const draw = drawRef.current;
    if (editFeatureIdRef.current) {
      draw?.clear();
      editFeatureIdRef.current = null;
      setTarget(null);
      setCoordText("");
    }
    activeKindRef.current = kind;
    const geometry = featuresRef.current[kind]?.geometry ?? "polygon";
    draw?.setMode(geometry === "point" ? "point" : "polygon");
  }, []);

  // Load an existing feature into select mode for editing + mirror it to coordText.
  const startEdit = useCallback((kind: string, id: string, geom: Geometry) => {
    const draw = drawRef.current;
    const feat = featuresRef.current[kind];
    if (!draw || !feat) return;
    draw.clear();
    setTarget({ kind, id });
    if (feat.geometry === "point") {
      const pt = geom as Point;
      setCoordText(pointToText(pt));
      draw.setMode("select");
      draw.addFeatures([{ type: "Feature", geometry: { type: "Point", coordinates: pt.coordinates }, properties: { mode: "point" } } as never]);
    } else {
      const ring = firstRing(geom as unknown as { type: string; coordinates: unknown });
      setCoordText(ringToText(ring));
      if (ring.length < 3) {
        editFeatureIdRef.current = null;
        return;
      }
      draw.setMode("select");
      draw.addFeatures([{ type: "Feature", geometry: { type: "Polygon", coordinates: [ring] }, properties: { mode: "polygon" } } as never]);
    }
    const snap = draw.getSnapshot();
    const fid = snap.length ? String(snap[snap.length - 1].id) : null;
    editFeatureIdRef.current = fid;
    if (fid) draw.selectFeature(fid);
  }, []);

  // Exit editing: clear the scratch feature, reset to point-draw mode.
  const exitEdit = useCallback(() => {
    const draw = drawRef.current;
    if (draw) {
      draw.clear();
      draw.setMode("point");
    }
    editFeatureIdRef.current = null;
    setTarget(null);
    setCoordText("");
    activeKindRef.current = null;
  }, []);

  // Remove every drawn shape and end any edit. The drawing mode stays as it is.
  const clear = useCallback(() => {
    drawRef.current?.clear();
    editFeatureIdRef.current = null;
    setTarget(null);
    setCoordText("");
  }, []);

  // The live geometry of the feature currently being edited (the dragged shape), or null.
  const draggedGeometry = useCallback((): Geometry | null => {
    const fid = editFeatureIdRef.current;
    const f = drawRef.current?.getSnapshot().find((x) => String(x.id) === fid);
    return f ? (f.geometry as unknown as Geometry) : null;
  }, []);

  // Parse coordText (or given text) using the active feature's geometry kind.
  const parseCoordText = useCallback((text?: string): Geometry | null => {
    const t = targetRef.current;
    if (!t) return null;
    const feat = featuresRef.current[t.kind];
    if (!feat) return null;
    const raw = text ?? coordTextRef.current;
    return feat.geometry === "point" ? parsePointText(raw) : parseRingText(raw);
  }, []);

  // Update the active scratch feature's geometry in Terra Draw while keeping it selected.
  const setFeatureGeometry = useCallback((geom: Geometry): boolean => {
    const draw = drawRef.current;
    const fid = editFeatureIdRef.current;
    if (!draw || !fid) return false;
    syncingGeomRef.current = true;
    try {
      draw.updateFeatureGeometry(fid, geom as never);
      return true;
    } catch {
      return false;
    } finally {
      syncingGeomRef.current = false;
    }
  }, []);

  // Save the edit as dragged on the map (calls the kind's onUpdate), then exit.
  const saveDragged = useCallback(async (): Promise<boolean> => {
    const t = target;
    const geom = draggedGeometry();
    if (!t || !geom) return false;
    await featuresRef.current[t.kind].onUpdate(t.id, geom);
    exitEdit();
    return true;
  }, [target, draggedGeometry, exitEdit]);

  // Save the edit from the coordText box (parse → onUpdate), then exit. Returns false if
  // the text is invalid — polygons parse a ring, points parse one coord.
  const applyCoordText = useCallback(async (): Promise<boolean> => {
    const t = target;
    if (!t) return false;
    const feat = featuresRef.current[t.kind];
    const geom: Geometry | null = feat.geometry === "point" ? parsePointText(coordText) : parseRingText(coordText);
    if (!geom) return false;
    await feat.onUpdate(t.id, geom);
    exitEdit();
    return true;
  }, [target, coordText, exitEdit]);

  const editingPolygon = target !== null && opts.features[target.kind]?.geometry === "polygon";

  return {
    startDraw,
    startEdit,
    exitEdit,
    clear,
    saveDragged,
    applyCoordText,
    draggedGeometry,
    parseCoordText,
    setFeatureGeometry,
    coordText,
    setCoordText,
    target,
    editingPolygon,
  };
}
