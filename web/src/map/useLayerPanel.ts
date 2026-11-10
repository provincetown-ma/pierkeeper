import { useEffect, useRef, useState, type RefObject } from "react";
import type * as maplibregl from "maplibre-gl";
import { addLayerToggles, type LayerToggles } from "./layerToggles";
import type { MapData } from "./useMapData";

// useLayerPanel mounts the "Map layers" panel (map/layerToggles.ts) once the harbor is drawn:
// open on the harbor page (`startOpen`), folded to its icon button on an embedded map (and on a
// phone always). It refreshes the panel when the data changes, so a layer whose data arrives
// late (the inventory) gets its row. It reports whether Depth is on, for the depth legend.
// `prefix` names the harbor the rows act on (the current town on the one map). When it changes
// (a town switch), the panel leaves the map and a new one mounts when the data of the new town
// arrives.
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

  // Mount once for each harbor, the first time it is drawn. The panel stays while the data is
  // read again (an editor page after a save), so its state stays too. It leaves the map only
  // when the harbor it acts on changes (the prefix: a town switch on the one map); a new one mounts when the data of the new town arrives.
  const mountedFor = useRef<string | undefined>(undefined);
  const dispose = () => {
    const toggles = togglesRef.current;
    if (!toggles) return;
    togglesRef.current = null;
    try {
      toggles.dispose();
    } catch {
      // The map is already removed (the page closed): it dropped the control with it.
    }
    setDepthOn(false);
  };
  useEffect(() => {
    const map = mapRef.current;
    const l = latest.current;
    if (togglesRef.current && mountedFor.current !== prefix) dispose();
    if (!map || !ready || !enabled || !l.data || togglesRef.current) return;
    togglesRef.current = addLayerToggles(map, { data: l.data, brand: l.brand, admin: l.admin, startOpen: l.startOpen, onDepthToggle: setDepthOn, prefix });
    mountedFor.current = prefix;
    // dispose reads only refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
