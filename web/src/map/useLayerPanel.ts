import { useEffect, useRef, useState, type RefObject } from "react";
import type * as maplibregl from "maplibre-gl";
import { addLayerToggles, type LayerToggles } from "./layerToggles";
import type { MapData } from "./useMapData";

// useLayerPanel mounts the "Map layers" panel (map/layerToggles.ts) once the harbor is drawn:
// open on the harbor page (`startOpen`), folded to its icon button on an embedded map (and on a
// phone always). It refreshes the panel when the data changes, so a layer whose data arrives
// late (the inventory) gets its row. It reports whether Depth is on, for the depth legend.
// `prefix` names the harbor the rows act on (the current town on the one map). When it changes,
// or the data goes away (a town switch), the panel leaves the map and a new one mounts when the
// data of the new town arrives.
// Call it AFTER the hook that draws the harbor: its effects must run after the layers exist.
export function useLayerPanel(opts: {
  mapRef: RefObject<maplibregl.Map | null>;
  ready: boolean;
  enabled: boolean;
  data: MapData | null | undefined;
  brand: string;
  admin: boolean;
  startOpen: boolean;
  prefix?: string;
}): { depthOn: boolean } {
  const { mapRef, ready, enabled, data, brand, admin, startOpen, prefix } = opts;
  const [depthOn, setDepthOn] = useState(false);
  const togglesRef = useRef<LayerToggles | null>(null);
  const latest = useRef({ data, brand, admin, startOpen });
  latest.current = { data, brand, admin, startOpen };
  const hasData = data != null;

  // Mount once for each harbor, the first time it is drawn. The cleanup takes the panel off a
  // map that stays (the town changed, or the data is being read again).
  useEffect(() => {
    const map = mapRef.current;
    const l = latest.current;
    if (!map || !ready || !enabled || !l.data || togglesRef.current) return;
    const toggles = addLayerToggles(map, { data: l.data, brand: l.brand, admin: l.admin, startOpen: l.startOpen, onDepthToggle: setDepthOn, prefix });
    togglesRef.current = toggles;
    return () => {
      try {
        toggles.dispose();
      } catch {
        // The map is already removed (the page closed): it dropped the control with it.
      }
      if (togglesRef.current === toggles) togglesRef.current = null;
      setDepthOn(false);
    };
  }, [mapRef, ready, enabled, hasData, prefix]);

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
