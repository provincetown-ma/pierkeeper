import { useEffect, useRef, type RefObject } from "react";
import type * as maplibregl from "maplibre-gl";
import { upsertSource } from "./harborLayers";
import { TOWN_STYLES, OTHER_TOWN_FADE, TOWN_CURRENT_LINE_WIDTH, TOWN_OTHER_LINE_WIDTH } from "./featureStyles";

// The layer of the towns' areas; the map's click order asks it which town was clicked.
export const TOWN_FILL_LAYER = "towns-fill";
export const TOWN_LINE_LAYER = "towns-line";

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

// A town that uses HarborMaster has a slug (GET /towns).
const linked: maplibregl.ExpressionSpecification = ["to-boolean", ["get", "slug"]];
// The town's brand color; a missing or bad value falls back to slate-900.
const brand: maplibregl.ExpressionSpecification = ["to-color", ["get", "color"], TOWN_STYLES.linkedFallback];

// useTownLayers draws the towns of New England (GET /towns) on the map of the region: source
// `towns`, a fill (`towns-fill`) and an outline (`towns-line`). The look is TOWN_STYLES; the fill
// of a linked town fades as the person zooms in to its harbor. The
// pointer shows over a linked town, because a click opens it. The click itself goes through the
// map's click order (HarborMap, clickTarget). `pointerAllowed` is false while a click places
// something (the crosshair stays). `pointerAt` says whether another town's harbor answers a click
// at a point (HarborMap `others`): the same handler shows the pointer there too, so two handlers
// never fight over the cursor.
export function useTownLayers(opts: {
  mapRef: RefObject<maplibregl.Map | null>;
  ready: boolean;
  towns: GeoJSON.FeatureCollection | null | undefined;
  pointerAllowed: () => boolean;
  pointerAt?: (point: maplibregl.PointLike) => boolean;
  // The town of the page (a town's own map). Its outline is stronger, no town tints the water,
  // and the pointer does not show over it (a click on it opens nothing).
  current?: string | null;
}) {
  const { mapRef, ready, towns, pointerAllowed, pointerAt, current } = opts;

  // The paint that depends on the current town. A change of the current town sets it again with
  // setPaintProperty: no layer is removed or added. The outline is a data-driven value, so
  // MapLibre does not animate it; the harbors of the towns fade (harborLayers setHarborStrength).
  const paintFor = (cur: string | null | undefined) => ({
    // A linked town fades from zoom 10 to zoom 12, where its harbor draws. MapLibre allows
    // ["zoom"] only as the input of a top-level interpolate or step, so the case goes inside
    // each stop. On a town's own map no town tints the water.
    fillOpacity: cur
      ? TOWN_STYLES.otherFillOpacity
      : ([
          "interpolate", ["linear"], ["zoom"],
          10, ["case", linked, TOWN_STYLES.linkedFillOpacity, TOWN_STYLES.otherFillOpacity],
          12, ["case", linked, TOWN_STYLES.linkedFillOpacityNear, TOWN_STYLES.otherFillOpacity],
        ] as maplibregl.ExpressionSpecification),
    // The town of the page has the strong outline, the other linked towns a thinner and faded one.
    lineWidth: cur
      ? (["case", ["==", ["get", "slug"], cur], TOWN_CURRENT_LINE_WIDTH, linked, TOWN_OTHER_LINE_WIDTH, TOWN_STYLES.otherLineWidth] as maplibregl.ExpressionSpecification)
      : (["case", linked, TOWN_STYLES.linkedLineWidth, TOWN_STYLES.otherLineWidth] as maplibregl.ExpressionSpecification),
    lineOpacity: cur ? (["case", ["==", ["get", "slug"], cur], 1, OTHER_TOWN_FADE] as maplibregl.ExpressionSpecification) : 1,
  });

  const appliedRef = useRef<string | null | undefined>(undefined);
  const currentRef = useRef(current);
  currentRef.current = current;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    if (!towns && !map.getSource("towns")) return;
    upsertSource(map, "towns", towns ?? EMPTY);
    if (!map.getLayer(TOWN_FILL_LAYER)) {
      const p = paintFor(current);
      appliedRef.current = current;
      map.addLayer({
        id: TOWN_FILL_LAYER,
        type: "fill",
        source: "towns",
        paint: {
          "fill-color": ["case", linked, brand, TOWN_STYLES.otherFill],
          "fill-opacity": p.fillOpacity,
        },
      });
      map.addLayer({
        id: TOWN_LINE_LAYER,
        type: "line",
        source: "towns",
        paint: {
          "line-color": ["case", linked, brand, TOWN_STYLES.otherLine],
          "line-width": p.lineWidth,
          "line-opacity": p.lineOpacity,
        },
      });
    }
  }, [mapRef, ready, towns]);

  // The current town changed on a map that stays (a town switch).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !map.getLayer(TOWN_FILL_LAYER) || appliedRef.current === current) return;
    appliedRef.current = current;
    const p = paintFor(current);
    map.setPaintProperty(TOWN_FILL_LAYER, "fill-opacity", p.fillOpacity);
    map.setPaintProperty(TOWN_LINE_LAYER, "line-width", p.lineWidth);
    map.setPaintProperty(TOWN_LINE_LAYER, "line-opacity", p.lineOpacity);
    // paintFor reads only constants and its argument.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapRef, ready, current]);

  // The pointer over a linked town. MapLibre checks the layer when the event fires, so this
  // works before the layer exists.
  const enabled = !!towns;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !enabled) return;
    let pointer = false;
    const move = (ev: maplibregl.MapLayerMouseEvent) => {
      if (!pointerAllowed()) return;
      const slug = ev.features?.[0]?.properties?.slug;
      const on = (!!slug && slug !== currentRef.current) || (pointerAt?.(ev.point) ?? false);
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
    // pointerAllowed and pointerAt read refs of the map; they never need a new handler.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapRef, ready, enabled]);
}
