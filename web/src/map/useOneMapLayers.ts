import { useCallback, useEffect, useRef, type RefObject } from "react";
import type * as maplibregl from "maplibre-gl";
import { demoteHarbor, removeHarborLayers, renderHarborLayers, setHarborStrength } from "./harborLayers";
import { applyMooringStatusFilter } from "./layerToggles";
import { OTHER_TOWN_FADE } from "./featureStyles";
import { townPrefix } from "./regionClick";
import { REGION_MAX_TOWNS, type RegionTown } from "./useRegionTowns";
import type { MapData } from "./useMapData";

// One harbor of the one map: the town, its brand color and its data.
export type FrameHarbor = RegionTown;

// The one map keeps at most this many harbors: the six that the region hook reads, and the
// current town. The least recently listed town that is not current leaves first.
export const MAX_DRAWN_TOWNS = REGION_MAX_TOWNS + 1;

type Drawn = { data: MapData; brand: string; strength: number; current: boolean; used: number };

// useOneMapLayers draws every town of the one map (docs/architecture/maps.md, "One map"). Each
// town has its own prefix (townPrefix). The current town (the URL's town) draws at full strength;
// every other town draws at OTHER_TOWN_FADE. At the root there is no current town and every town
// draws at full strength.
//
// A town switch only changes strengths, with setHarborStrength: no vector layer is removed or added, so
// MapLibre fades the old town and brightens the new one over the transition time of the style.
// A town stays on the map until another town needs its place (MAX_DRAWN_TOWNS), so neither town
// disappears while the data of the new current town loads. The current town's own data (the
// page) replaces the public data of the region hook in place (the source updates). Only the
// current town has the depth and sonar rasters: they leave when the town stops being current
// (demoteHarbor).
//
// Returns a function that lists the slugs on the map, for the click order.
export function useOneMapLayers(opts: {
  mapRef: RefObject<maplibregl.Map | null>;
  ready: boolean;
  enabled: boolean;
  harbors: FrameHarbor[];
  current: string | null;
  is3D?: boolean;
}): () => string[] {
  const { mapRef, ready, enabled, harbors, current, is3D } = opts;
  const drawn = useRef(new Map<string, Drawn>());
  const drawnOn = useRef<maplibregl.Map | null>(null);
  const tick = useRef(0);
  const is3DRef = useRef(!!is3D);
  is3DRef.current = !!is3D;

  useEffect(() => {
    const map = mapRef.current;
    if (!enabled || !map || !ready) return;
    // A new map (the old one was removed) starts with nothing drawn.
    if (drawnOn.current !== map) {
      drawn.current.clear();
      drawnOn.current = map;
    }
    const strengthOf = (slug: string) => (current === null || slug === current ? 1 : OTHER_TOWN_FADE);
    // A town that was current and is not any more: its rasters leave the map, and the choices of
    // its layer panel end (it may not be in `harbors` now, so this reads what is drawn).
    for (const [slug, d] of drawn.current) {
      if (!d.current || slug === current) continue;
      demoteHarbor(map, townPrefix(slug));
      applyMooringStatusFilter(map, false, townPrefix(slug));
      d.current = false;
    }
    for (const h of harbors) {
      const prefix = townPrefix(h.slug);
      const isCurrent = h.slug === current;
      const prev = drawn.current.get(h.slug);
      if (!prev || prev.data !== h.data || prev.brand !== h.brand || prev.current !== isCurrent) {
        // A layer that is new on a town already drawn takes the strength that town has now.
        renderHarborLayers(map, h.data, h.brand, { prefix, current: isCurrent, strength: prev ? prev.strength : strengthOf(h.slug), is3D: is3DRef.current });
        // Another town shows the public moorings; the layer panel owns the filter of the current town.
        if (!isCurrent) applyMooringStatusFilter(map, false, prefix);
      }
      drawn.current.set(h.slug, { data: h.data, brand: h.brand, strength: prev ? prev.strength : strengthOf(h.slug), current: isCurrent, used: ++tick.current });
    }
    // The strengths: a change of the current town fades one town and brightens another.
    for (const [slug, d] of drawn.current) {
      const s = strengthOf(slug);
      if (d.strength === s) continue;
      setHarborStrength(map, townPrefix(slug), s);
      if (s !== 1) applyMooringStatusFilter(map, false, townPrefix(slug));
      d.strength = s;
    }
    // Make room: drop the least recently listed town that is not current.
    while (drawn.current.size > MAX_DRAWN_TOWNS) {
      const old = [...drawn.current.entries()].filter(([slug]) => slug !== current).sort((a, b) => a[1].used - b[1].used)[0];
      if (!old) break;
      removeHarborLayers(map, townPrefix(old[0]));
      drawn.current.delete(old[0]);
    }
  }, [mapRef, ready, enabled, harbors, current]);

  return useCallback(() => [...drawn.current.keys()], []);
}
