import { useEffect, useMemo, useRef, useState } from "react";
import type { AvailableInventory } from "@harbor/core";
import { clientFor } from "../auth/csrf";
import { bboxOf, bboxIntersects, type Bbox } from "../lib/geoBounds";
import { withInventory } from "../inventory/mapLayer";
import type { MapData } from "./useMapData";
import { TOWN_STYLES } from "./featureStyles";

// The root map draws the harbors of the towns in view from this zoom.
export const REGION_MIN_ZOOM = 11;
// The root map draws at most this many other towns at one time.
export const REGION_MAX_TOWNS = 6;
export type RegionTown = { slug: string; brand: string; data: MapData };

// The harbors read in this page session, by identity and town. A failed read is kept as null,
// so the hook does not ask again. A page load clears the cache.
const cache = new Map<string, Promise<MapData | null>>();
const keyOf = (identity: string, slug: string) => `${identity}|${slug}`;

// resetRegionCache empties the cache (tests).
export function resetRegionCache() {
  cache.clear();
}

// loadRegionTown reads one town's harbor once for each identity: its GET /map, and its GET
// /inventory/available merged with withInventory (the helper the harbor page uses). A failed
// /map gives null. A failed inventory read gives the harbor without inventory.
export function loadRegionTown(identity: string, slug: string): Promise<MapData | null> {
  const key = keyOf(identity, slug);
  let p = cache.get(key);
  if (!p) {
    const c = clientFor(slug);
    p = Promise.all([
      c.GET("/map"),
      c.GET("/inventory/available", {}).catch(() => ({ data: undefined })),
    ])
      .then(([m, inv]) =>
        m.data ? withInventory(m.data as unknown as MapData, inv.data as AvailableInventory[] | undefined) : null,
      )
      .catch(() => null);
    cache.set(key, p);
  }
  return p;
}

// useRegionTowns gives the root map the harbor of each linked town (a town with a slug in GET
// /towns) whose boundary box meets the view at zoom 11 or more. Each town is read from its own
// /<slug>/api/v1/map and /inventory/available, so the town's privacy setting applies. It keeps
// the six towns seen most recently, the most recent first; the least recently seen is dropped.
// Below zoom 11 the list does not change. A town that fails to load is left out, and the other
// towns still draw. The list keeps its identity while its content is the same, so HarborMap does
// not draw every town again on each move of the map.
export function useRegionTowns(opts: {
  towns: GeoJSON.FeatureCollection | null;
  view: { zoom: number; bounds: Bbox } | null;
  identity: string;
  // A town to leave out: the town of the page (its own map draws its harbor).
  exclude?: string | null;
}): RegionTown[] {
  const { towns, view, identity, exclude } = opts;
  // The linked towns, with their boxes, computed once for each towns list.
  const linked = useMemo(
    () =>
      (towns?.features ?? []).flatMap((f) => {
        const slug = typeof f.properties?.slug === "string" ? f.properties.slug : "";
        const box = bboxOf(f.geometry);
        const color = typeof f.properties?.color === "string" && f.properties.color ? f.properties.color : TOWN_STYLES.linkedFallback;
        return slug && slug !== exclude && box ? [{ slug, box, color }] : [];
      }),
    [towns, exclude],
  );

  // slug → the tick of the last view that showed the town.
  const seen = useRef(new Map<string, number>());
  const tick = useRef(0);
  const [order, setOrder] = useState<string[]>([]);
  useEffect(() => {
    if (!view || view.zoom < REGION_MIN_ZOOM) return;
    const t = ++tick.current;
    for (const l of linked) if (bboxIntersects(l.box, view.bounds)) seen.current.set(l.slug, t);
    const top = [...seen.current.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, REGION_MAX_TOWNS)
      .map(([s]) => s);
    setOrder((prev) => (prev.join() === top.join() ? prev : top));
  }, [view, linked]);

  // The answers, by identity and town (keyOf), so an answer for another identity is never shown.
  const [loaded, setLoaded] = useState<Record<string, MapData | null>>({});
  useEffect(() => {
    let live = true;
    for (const slug of order) {
      const key = keyOf(identity, slug);
      if (key in loaded) continue;
      void loadRegionTown(identity, slug).then((d) => {
        if (live) setLoaded((m) => (key in m ? m : { ...m, [key]: d }));
      });
    }
    return () => {
      live = false;
    };
  }, [order, identity, loaded]);

  // The same array while the towns and their data are the same.
  const last = useRef<RegionTown[]>([]);
  return useMemo(() => {
    const next = order.flatMap((slug) => {
      const d = loaded[keyOf(identity, slug)];
      const l = linked.find((x) => x.slug === slug);
      return d && l ? [{ slug, brand: l.color, data: d }] : [];
    });
    const prev = last.current;
    const same =
      prev.length === next.length &&
      prev.every((p, i) => p.slug === next[i].slug && p.brand === next[i].brand && p.data === next[i].data);
    if (!same) last.current = next;
    return last.current;
  }, [order, loaded, linked, identity]);
}
