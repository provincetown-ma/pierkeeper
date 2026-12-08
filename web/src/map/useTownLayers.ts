import { useEffect, useRef, type RefObject } from "react";
import type * as maplibregl from "maplibre-gl";
import { upsertSource } from "./harborLayers";
import { bboxOf } from "../lib/geoBounds";
import {
  TOWN_STYLES,
  TIDELINE_TOWN_MARKS,
  OTHER_TOWN_FADE,
  TOWN_CURRENT_LINE_WIDTH,
  TOWN_OTHER_LINE_WIDTH,
} from "./featureStyles";

// The layer of the towns' areas; the map's click order asks it which town was clicked.
export const TOWN_FILL_LAYER = "towns-fill";
export const TOWN_LINE_LAYER = "towns-line";
export const TOWN_DOTS_LAYER = "towns-dots";
export const TOWN_SELECTED_HALO_LAYER = "towns-selected-halo";
export const TOWN_POINTS_SOURCE = "town-points";

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

// A town that uses PierKeeper has a slug (GET /towns).
const linked: maplibregl.ExpressionSpecification = ["to-boolean", ["get", "slug"]];
// The town's brand color; a missing or bad value falls back to slate-900.
const brand: maplibregl.ExpressionSpecification = ["to-color", ["get", "color"], TOWN_STYLES.linkedFallback];

/**
 * Convert town features to Point features using existing Points or polygon bounding-box centers.
 */
export function toTownPoints(towns: GeoJSON.FeatureCollection): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  for (const feature of towns.features) {
    if (feature.geometry?.type === "Point") {
      features.push(feature);
      continue;
    }
    const box = bboxOf(feature.geometry);
    if (!box) continue;
    features.push({
      type: "Feature",
      id: feature.id,
      properties: feature.properties,
      geometry: {
        type: "Point",
        coordinates: [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2],
      },
    });
  }
  return { type: "FeatureCollection", features };
}

function selectedMatch(selectedTown: string | null | undefined): maplibregl.ExpressionSpecification {
  if (!selectedTown) return ["==", ["get", "geoid"], "__none__"];
  return ["any", ["==", ["get", "geoid"], selectedTown], ["==", ["get", "slug"], selectedTown]];
}

function dotsPaintFor(selectedTown: string | null | undefined) {
  const isSelected = selectedMatch(selectedTown);
  return {
    circleColor: [
      "case",
      isSelected,
      TIDELINE_TOWN_MARKS.selectedFill,
      linked,
      TIDELINE_TOWN_MARKS.activeFill,
      TIDELINE_TOWN_MARKS.listedFill,
    ] as maplibregl.ExpressionSpecification,
    circleRadius: ["case", isSelected, 8, linked, 7, 5] as maplibregl.ExpressionSpecification,
    circleStrokeColor: [
      "case",
      isSelected,
      TIDELINE_TOWN_MARKS.selectedStroke,
      linked,
      TIDELINE_TOWN_MARKS.selectedStroke,
      TIDELINE_TOWN_MARKS.listedStroke,
    ] as maplibregl.ExpressionSpecification,
    circleStrokeWidth: ["case", isSelected, 2.5, linked, 2, 1.5] as maplibregl.ExpressionSpecification,
  };
}

// useTownLayers draws the towns of New England (GET /towns) on the map of the region: source
// `towns`, a fill (`towns-fill`) and an outline (`towns-line`). The look is TOWN_STYLES; the fill
// of a linked town fades as the person zooms in to its harbor. When `showTownMarks` is true, it
// keeps `towns-fill` transparent for clicks and draws Tideline dots (`towns-dots`) and a selected
// halo (`towns-selected-halo`) on the `town-points` source.
// The pointer shows over a linked town, because a click opens it. The click itself goes through the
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
  showTownMarks?: boolean;
  selectedTown?: string | null;
  selectAnyTown?: boolean;
}) {
  const {
    mapRef,
    ready,
    towns,
    pointerAllowed,
    pointerAt,
    current,
    showTownMarks = false,
    selectedTown = null,
    selectAnyTown = false,
  } = opts;

  // The paint that depends on the current town and chart mark mode. A change updates paint
  // properties with setPaintProperty: no layer is removed or added.
  const paintFor = (cur: string | null | undefined, marks: boolean) => ({
    // Keep towns-fill transparent (0.01) when showTownMarks is true so nautical chart shoals stay clear.
    fillOpacity:
      marks || cur
        ? TOWN_STYLES.otherFillOpacity
        : ([
            "interpolate",
            ["linear"],
            ["zoom"],
            10,
            ["case", linked, TOWN_STYLES.linkedFillOpacity, TOWN_STYLES.otherFillOpacity],
            12,
            ["case", linked, TOWN_STYLES.linkedFillOpacityNear, TOWN_STYLES.otherFillOpacity],
          ] as maplibregl.ExpressionSpecification),
    // The town of the page has the strong outline, the other linked towns a thinner and faded one.
    lineWidth: cur
      ? (["case", ["==", ["get", "slug"], cur], TOWN_CURRENT_LINE_WIDTH, linked, TOWN_OTHER_LINE_WIDTH, TOWN_STYLES.otherLineWidth] as maplibregl.ExpressionSpecification)
      : (["case", linked, TOWN_STYLES.linkedLineWidth, TOWN_STYLES.otherLineWidth] as maplibregl.ExpressionSpecification),
    lineOpacity: marks
      ? (cur ? (["case", ["==", ["get", "slug"], cur], 0.8, 0] as maplibregl.ExpressionSpecification) : 0)
      : cur
        ? (["case", ["==", ["get", "slug"], cur], 1, OTHER_TOWN_FADE] as maplibregl.ExpressionSpecification)
        : 1,
  });

  const appliedRef = useRef<{ current: string | null | undefined; showTownMarks: boolean; selectedTown: string | null } | null>(null);
  const currentRef = useRef(current);
  currentRef.current = current;
  const selectAnyTownRef = useRef(selectAnyTown);
  selectAnyTownRef.current = selectAnyTown;

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    if (!towns && !map.getSource("towns")) return;
    upsertSource(map, "towns", towns ?? EMPTY);
    if (showTownMarks || map.getSource(TOWN_POINTS_SOURCE)) {
      upsertSource(map, TOWN_POINTS_SOURCE, towns ? toTownPoints(towns) : EMPTY);
    }
    if (!map.getLayer(TOWN_FILL_LAYER)) {
      const p = paintFor(current, showTownMarks);
      appliedRef.current = { current, showTownMarks, selectedTown };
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
    if (showTownMarks && !map.getLayer(TOWN_SELECTED_HALO_LAYER)) {
      map.addLayer({
        id: TOWN_SELECTED_HALO_LAYER,
        type: "circle",
        source: TOWN_POINTS_SOURCE,
        filter: selectedMatch(selectedTown),
        paint: {
          "circle-color": TIDELINE_TOWN_MARKS.selectedHalo,
          "circle-radius": ["case", linked, 15, 13],
          "circle-stroke-width": 0,
        },
      });
    }
    if (showTownMarks && !map.getLayer(TOWN_DOTS_LAYER)) {
      const dp = dotsPaintFor(selectedTown);
      map.addLayer({
        id: TOWN_DOTS_LAYER,
        type: "circle",
        source: TOWN_POINTS_SOURCE,
        paint: {
          "circle-color": dp.circleColor,
          "circle-radius": dp.circleRadius,
          "circle-stroke-color": dp.circleStrokeColor,
          "circle-stroke-width": dp.circleStrokeWidth,
        },
      });
    }
  }, [mapRef, ready, towns, showTownMarks]);

  // Update town paint, visibility, and selected mark when current town, showTownMarks, or selectedTown changes.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !map.getLayer(TOWN_FILL_LAYER)) return;
    const prev = appliedRef.current;
    if (
      prev &&
      prev.current === current &&
      prev.showTownMarks === showTownMarks &&
      prev.selectedTown === selectedTown
    ) {
      return;
    }
    appliedRef.current = { current, showTownMarks, selectedTown };
    const p = paintFor(current, showTownMarks);
    map.setPaintProperty(TOWN_FILL_LAYER, "fill-opacity", p.fillOpacity);
    map.setPaintProperty(TOWN_LINE_LAYER, "line-width", p.lineWidth);
    map.setPaintProperty(TOWN_LINE_LAYER, "line-opacity", p.lineOpacity);

    if (map.getLayer(TOWN_SELECTED_HALO_LAYER)) {
      map.setLayoutProperty(TOWN_SELECTED_HALO_LAYER, "visibility", showTownMarks ? "visible" : "none");
      map.setFilter(TOWN_SELECTED_HALO_LAYER, selectedMatch(selectedTown));
    }
    if (map.getLayer(TOWN_DOTS_LAYER)) {
      const dp = dotsPaintFor(selectedTown);
      map.setLayoutProperty(TOWN_DOTS_LAYER, "visibility", showTownMarks ? "visible" : "none");
      map.setPaintProperty(TOWN_DOTS_LAYER, "circle-color", dp.circleColor);
      map.setPaintProperty(TOWN_DOTS_LAYER, "circle-radius", dp.circleRadius);
      map.setPaintProperty(TOWN_DOTS_LAYER, "circle-stroke-color", dp.circleStrokeColor);
      map.setPaintProperty(TOWN_DOTS_LAYER, "circle-stroke-width", dp.circleStrokeWidth);
    }
    // paintFor reads only constants and its arguments.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapRef, ready, current, showTownMarks, selectedTown]);

  // The pointer over a linked town or selectable dot. MapLibre checks the layer when the event fires,
  // so this works before the layer exists.
  const enabled = !!towns;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !enabled) return;
    let pointer = false;
    const move = (ev: maplibregl.MapLayerMouseEvent) => {
      if (!pointerAllowed()) return;
      const slug = ev.features?.[0]?.properties?.slug;
      const isCurrent = !!currentRef.current && slug === currentRef.current;
      const on = (!!slug && !isCurrent) || (pointerAt?.(ev.point) ?? false);
      if (on === pointer) return;
      pointer = on;
      map.getCanvas().style.cursor = on ? "pointer" : "";
    };
    const moveDot = (ev: maplibregl.MapLayerMouseEvent) => {
      if (!pointerAllowed()) return;
      const slug = ev.features?.[0]?.properties?.slug;
      const hasHit = (ev.features?.length ?? 0) > 0;
      const isCurrent = !!currentRef.current && slug === currentRef.current;
      const on = hasHit && !isCurrent && (selectAnyTownRef.current || !!slug);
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
    map.on("mousemove", TOWN_DOTS_LAYER, moveDot);
    map.on("mouseleave", TOWN_DOTS_LAYER, leave);
    return () => {
      map.off("mousemove", TOWN_FILL_LAYER, move);
      map.off("mouseleave", TOWN_FILL_LAYER, leave);
      map.off("mousemove", TOWN_DOTS_LAYER, moveDot);
      map.off("mouseleave", TOWN_DOTS_LAYER, leave);
    };
    // pointerAllowed and pointerAt read refs of the map; they never need a new handler.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapRef, ready, enabled]);
}
