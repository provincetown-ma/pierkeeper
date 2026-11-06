import { useEffect, type RefObject } from "react";
import type * as maplibregl from "maplibre-gl";
import { upsertSource } from "./harborLayers";
import { TOWN_STYLES } from "./featureStyles";

// The layer of the towns' areas; the map's click order asks it which town was clicked.
export const TOWN_FILL_LAYER = "towns-fill";
export const TOWN_LINE_LAYER = "towns-line";

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

// A town that uses HarborMaster has a slug (GET /towns).
const linked: maplibregl.ExpressionSpecification = ["to-boolean", ["get", "slug"]];
// The town's brand color; a missing or bad value falls back to slate-900.
const brand: maplibregl.ExpressionSpecification = ["to-color", ["get", "color"], TOWN_STYLES.linkedFallback];

// useTownLayers draws the towns of New England (GET /towns) on the map of the region: source
// `towns`, a fill (`towns-fill`) and an outline (`towns-line`). The look is TOWN_STYLES. The
// pointer shows over a linked town, because a click opens it. The click itself goes through the
// map's click order (HarborMap, clickTarget). `pointerAllowed` is false while a click places
// something (the crosshair stays).
export function useTownLayers(opts: {
  mapRef: RefObject<maplibregl.Map | null>;
  ready: boolean;
  towns: GeoJSON.FeatureCollection | null | undefined;
  pointerAllowed: () => boolean;
}) {
  const { mapRef, ready, towns, pointerAllowed } = opts;

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    if (!towns && !map.getSource("towns")) return;
    upsertSource(map, "towns", towns ?? EMPTY);
    if (!map.getLayer(TOWN_FILL_LAYER)) {
      map.addLayer({
        id: TOWN_FILL_LAYER,
        type: "fill",
        source: "towns",
        paint: {
          "fill-color": ["case", linked, brand, TOWN_STYLES.otherFill],
          "fill-opacity": ["case", linked, TOWN_STYLES.linkedFillOpacity, TOWN_STYLES.otherFillOpacity],
        },
      });
      map.addLayer({
        id: TOWN_LINE_LAYER,
        type: "line",
        source: "towns",
        paint: {
          "line-color": ["case", linked, brand, TOWN_STYLES.otherLine],
          "line-width": ["case", linked, TOWN_STYLES.linkedLineWidth, TOWN_STYLES.otherLineWidth],
        },
      });
    }
  }, [mapRef, ready, towns]);

  // The pointer over a linked town. MapLibre checks the layer when the event fires, so this
  // works before the layer exists.
  const enabled = !!towns;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !enabled) return;
    let pointer = false;
    const move = (ev: maplibregl.MapLayerMouseEvent) => {
      if (!pointerAllowed()) return;
      const on = !!ev.features?.[0]?.properties?.slug;
      if (on === pointer) return;
      pointer = on;
      map.getCanvas().style.cursor = on ? "pointer" : "";
    };
    const leave = () => {
      if (!pointer) return;
      pointer = false;
      if (pointerAllowed()) map.getCanvas().style.cursor = "";
    };
    map.on("mousemove", TOWN_FILL_LAYER, move);
    map.on("mouseleave", TOWN_FILL_LAYER, leave);
    return () => {
      map.off("mousemove", TOWN_FILL_LAYER, move);
      map.off("mouseleave", TOWN_FILL_LAYER, leave);
    };
    // pointerAllowed reads a ref of the map; it never needs a new handler.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapRef, ready, enabled]);
}
