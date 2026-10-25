import { useEffect, useRef, useState, type RefObject } from "react";
import type * as maplibregl from "maplibre-gl";
import { addLayerToggles, type LayerToggles } from "./layerToggles";
import type { MapData } from "./useMapData";

// useLayerPanel mounts the "Map layers" panel (map/layerToggles.ts) once the harbor is drawn:
// open on the harbor page (`startOpen`), folded to its icon button on an embedded map (and on a
// phone always). It refreshes the panel when the data changes, so a layer whose data arrives
// late (the inventory) gets its row. It reports whether Depth is on, for the depth legend.
// Call it AFTER the hook that draws the harbor: its effects must run after the layers exist.
export function useLayerPanel(opts: {
  mapRef: RefObject<maplibregl.Map | null>;
  ready: boolean;
  enabled: boolean;
  data: MapData | null | undefined;
  brand: string;
  admin: boolean;
  startOpen: boolean;
}): { depthOn: boolean } {
  const { mapRef, ready, enabled, data, brand, admin, startOpen } = opts;
  const [depthOn, setDepthOn] = useState(false);
  const togglesRef = useRef<LayerToggles | null>(null);
  const latest = useRef({ data, brand, admin, startOpen });
  latest.current = { data, brand, admin, startOpen };
  const hasData = data != null;

  // Mount once per map, the first time the harbor is drawn.
  useEffect(() => {
    const map = mapRef.current;
    const l = latest.current;
    if (!map || !ready || !enabled || !l.data || togglesRef.current) return;
    togglesRef.current = addLayerToggles(map, { data: l.data, brand: l.brand, admin: l.admin, startOpen: l.startOpen, onDepthToggle: setDepthOn });
    // The map's removal drops the control with it.
  }, [mapRef, ready, enabled, hasData]);

  // A forgotten panel on a removed map must not be refreshed.
  useEffect(() => {
    if (!ready) togglesRef.current = null;
  }, [ready]);

  // New data (or a new viewer): add the rows that are now due.
  useEffect(() => {
    if (togglesRef.current && data) togglesRef.current.refresh(data, admin);
  }, [data, admin]);

  return { depthOn };
}
