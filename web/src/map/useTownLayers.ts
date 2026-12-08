import { useEffect, useRef, type RefObject } from "react";
import type * as maplibregl from "maplibre-gl";
import { upsertSource } from "./harborLayers";
import {
  TOWN_STYLES,
  TIDELINE_TOWN_OUTLINES,
  OTHER_TOWN_FADE,
  TOWN_CURRENT_LINE_WIDTH,
  TOWN_OTHER_LINE_WIDTH,
} from "./featureStyles";

// The layer of the towns' areas; the map's click order asks it which town was clicked.
export const TOWN_FILL_LAYER = "towns-fill";
export const TOWN_LINE_LAYER = "towns-line";
export const TOWN_HOVER_FILL_LAYER = "towns-hover-fill";
export const TOWN_HOVER_GLOW_LAYER = "towns-hover-glow";
export const TOWN_HOVER_LINE_LAYER = "towns-hover-line";
export const TOWN_SELECTED_FILL_LAYER = "towns-selected-fill";
export const TOWN_SELECTED_GLOW_LAYER = "towns-selected-glow";
export const TOWN_SELECTED_LINE_LAYER = "towns-selected-line";

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

// A town that uses PierKeeper has a slug (GET /towns).
const linked: maplibregl.ExpressionSpecification = ["to-boolean", ["get", "slug"]];
// A town hidden by a super user (GET /admin/towns/geojson).
const hidden: maplibregl.ExpressionSpecification = ["==", ["get", "hidden"], true];
// The town's brand color; a missing or bad value falls back to slate-900.
const brand: maplibregl.ExpressionSpecification = ["to-color", ["get", "color"], TOWN_STYLES.linkedFallback];

function townMatch(townId: string | null | undefined): maplibregl.ExpressionSpecification {
  if (!townId) return ["==", ["get", "geoid"], "__none__"];
  return ["any", ["==", ["get", "geoid"], townId], ["==", ["get", "slug"], townId]];
}

// useTownLayers draws the towns of New England (GET /towns) on the map of the region: source
// `towns`, a fill (`towns-fill`) and an outline (`towns-line`). The look is TOWN_STYLES; the fill
// of a linked town fades as the person zooms in to its harbor. When `showTownMarks` is true, it
// keeps `towns-fill` transparent for clicks, draws quiet boundary outlines, and adds subtle hover
// glow and selection highlight layers on the `towns` source.
// The pointer shows over a linked town (or any town when `selectAnyTown` is true), because a
// click opens it. The click itself goes through the map's click order (HarborMap, clickTarget).
// `pointerAllowed` is false while a click places something (the crosshair stays). `pointerAt`
// says whether another town's harbor answers a click at a point (HarborMap `others`): the same
// handler shows the pointer there too, so two handlers never fight over the cursor.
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

  // The paint that depends on the current town and chart outline mode. A change updates paint
  // properties with setPaintProperty: no layer is removed or added.
  const paintFor = (cur: string | null | undefined, marks: boolean) => ({
    // Keep non-hidden towns-fill transparent (0.01) when showTownMarks is true so chart/satellite waters stay clear.
    fillOpacity: cur
      ? TOWN_STYLES.otherFillOpacity
      : marks
        ? (["case", hidden, TIDELINE_TOWN_OUTLINES.hiddenFillOpacity, TOWN_STYLES.otherFillOpacity] as maplibregl.ExpressionSpecification)
        : ([
            "interpolate",
            ["linear"],
            ["zoom"],
            10,
            ["case", linked, TOWN_STYLES.linkedFillOpacity, TOWN_STYLES.otherFillOpacity],
            12,
            ["case", linked, TOWN_STYLES.linkedFillOpacityNear, TOWN_STYLES.otherFillOpacity],
          ] as maplibregl.ExpressionSpecification),
    // The town of the page has the strong outline, linked towns a quiet boundary, others thinner.
    lineWidth: marks
      ? cur
        ? (["case", ["==", ["get", "slug"], cur], TOWN_CURRENT_LINE_WIDTH, linked, TIDELINE_TOWN_OUTLINES.activeLineWidth, hidden, TIDELINE_TOWN_OUTLINES.hiddenLineWidth, TIDELINE_TOWN_OUTLINES.listedLineWidth] as maplibregl.ExpressionSpecification)
        : (["case", linked, TIDELINE_TOWN_OUTLINES.activeLineWidth, hidden, TIDELINE_TOWN_OUTLINES.hiddenLineWidth, TIDELINE_TOWN_OUTLINES.listedLineWidth] as maplibregl.ExpressionSpecification)
      : cur
        ? (["case", ["==", ["get", "slug"], cur], TOWN_CURRENT_LINE_WIDTH, linked, TOWN_OTHER_LINE_WIDTH, TOWN_STYLES.otherLineWidth] as maplibregl.ExpressionSpecification)
        : (["case", linked, TOWN_STYLES.linkedLineWidth, TOWN_STYLES.otherLineWidth] as maplibregl.ExpressionSpecification),
    lineOpacity: marks
      ? cur
        ? (["case", ["==", ["get", "slug"], cur], 0.85, linked, TIDELINE_TOWN_OUTLINES.activeLineOpacity, hidden, TIDELINE_TOWN_OUTLINES.hiddenLineOpacity, TIDELINE_TOWN_OUTLINES.listedLineOpacity] as maplibregl.ExpressionSpecification)
        : (["case", linked, TIDELINE_TOWN_OUTLINES.activeLineOpacity, hidden, TIDELINE_TOWN_OUTLINES.hiddenLineOpacity, TIDELINE_TOWN_OUTLINES.listedLineOpacity] as maplibregl.ExpressionSpecification)
      : cur
        ? (["case", ["==", ["get", "slug"], cur], 1, OTHER_TOWN_FADE] as maplibregl.ExpressionSpecification)
        : 1,
  });

  const appliedRef = useRef<{ current: string | null | undefined; showTownMarks: boolean; selectedTown: string | null } | null>(null);
  const currentRef = useRef(current);
  currentRef.current = current;
  const selectAnyTownRef = useRef(selectAnyTown);
  selectAnyTownRef.current = selectAnyTown;
  const showTownMarksRef = useRef(showTownMarks);
  showTownMarksRef.current = showTownMarks;

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    if (!towns && !map.getSource("towns")) return;
    upsertSource(map, "towns", towns ?? EMPTY);
    if (!map.getLayer(TOWN_FILL_LAYER)) {
      const p = paintFor(current, showTownMarks);
      appliedRef.current = { current, showTownMarks, selectedTown };
      map.addLayer({
        id: TOWN_FILL_LAYER,
        type: "fill",
        source: "towns",
        paint: {
          "fill-color": ["case", linked, brand, hidden, TIDELINE_TOWN_OUTLINES.hiddenFill, TOWN_STYLES.otherFill],
          "fill-opacity": p.fillOpacity,
        },
      });
      map.addLayer({
        id: TOWN_LINE_LAYER,
        type: "line",
        source: "towns",
        paint: {
          "line-color": ["case", linked, brand, hidden, TIDELINE_TOWN_OUTLINES.hiddenLineColor, TOWN_STYLES.otherLine],
          "line-width": p.lineWidth,
          "line-opacity": p.lineOpacity,
        },
      });
    }
    if (showTownMarks && !map.getLayer(TOWN_HOVER_FILL_LAYER)) {
      map.addLayer({
        id: TOWN_HOVER_FILL_LAYER,
        type: "fill",
        source: "towns",
        filter: townMatch(null),
        paint: {
          "fill-color": ["case", linked, brand, TIDELINE_TOWN_OUTLINES.hoverFill],
          "fill-opacity": TIDELINE_TOWN_OUTLINES.hoverFillOpacity,
        },
      });
    }
    if (showTownMarks && !map.getLayer(TOWN_HOVER_GLOW_LAYER)) {
      map.addLayer({
        id: TOWN_HOVER_GLOW_LAYER,
        type: "line",
        source: "towns",
        filter: townMatch(null),
        paint: {
          "line-color": ["case", linked, brand, TIDELINE_TOWN_OUTLINES.hoverGlow],
          "line-width": TIDELINE_TOWN_OUTLINES.hoverGlowWidth,
          "line-blur": TIDELINE_TOWN_OUTLINES.hoverGlowBlur,
          "line-opacity": TIDELINE_TOWN_OUTLINES.hoverGlowOpacity,
        },
      });
    }
    if (showTownMarks && !map.getLayer(TOWN_HOVER_LINE_LAYER)) {
      map.addLayer({
        id: TOWN_HOVER_LINE_LAYER,
        type: "line",
        source: "towns",
        filter: townMatch(null),
        paint: {
          "line-color": ["case", linked, brand, TIDELINE_TOWN_OUTLINES.hoverLine],
          "line-width": TIDELINE_TOWN_OUTLINES.hoverLineWidth,
          "line-opacity": TIDELINE_TOWN_OUTLINES.hoverLineOpacity,
        },
      });
    }
    if (showTownMarks && !map.getLayer(TOWN_SELECTED_FILL_LAYER)) {
      map.addLayer({
        id: TOWN_SELECTED_FILL_LAYER,
        type: "fill",
        source: "towns",
        filter: townMatch(selectedTown),
        paint: {
          "fill-color": TIDELINE_TOWN_OUTLINES.selectedFill,
          "fill-opacity": TIDELINE_TOWN_OUTLINES.selectedFillOpacity,
        },
      });
    }
    if (showTownMarks && !map.getLayer(TOWN_SELECTED_GLOW_LAYER)) {
      map.addLayer({
        id: TOWN_SELECTED_GLOW_LAYER,
        type: "line",
        source: "towns",
        filter: townMatch(selectedTown),
        paint: {
          "line-color": TIDELINE_TOWN_OUTLINES.selectedGlow,
          "line-width": TIDELINE_TOWN_OUTLINES.selectedGlowWidth,
          "line-blur": TIDELINE_TOWN_OUTLINES.selectedGlowBlur,
          "line-opacity": TIDELINE_TOWN_OUTLINES.selectedGlowOpacity,
        },
      });
    }
    if (showTownMarks && !map.getLayer(TOWN_SELECTED_LINE_LAYER)) {
      map.addLayer({
        id: TOWN_SELECTED_LINE_LAYER,
        type: "line",
        source: "towns",
        filter: townMatch(selectedTown),
        paint: {
          "line-color": TIDELINE_TOWN_OUTLINES.selectedLine,
          "line-width": TIDELINE_TOWN_OUTLINES.selectedLineWidth,
          "line-opacity": TIDELINE_TOWN_OUTLINES.selectedLineOpacity,
        },
      });
    }
    // paintFor reads only constants and its arguments.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapRef, ready, towns, showTownMarks]);

  // Update town paint, visibility, and selected outline when current town, showTownMarks, or selectedTown changes.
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

    const vis = showTownMarks ? "visible" : "none";
    for (const id of [
      TOWN_HOVER_FILL_LAYER,
      TOWN_HOVER_GLOW_LAYER,
      TOWN_HOVER_LINE_LAYER,
    ]) {
      if (map.getLayer(id)) {
        map.setLayoutProperty(id, "visibility", vis);
        if (!showTownMarks) map.setFilter(id, townMatch(null));
      }
    }
    const selectedFilter = townMatch(selectedTown);
    for (const id of [
      TOWN_SELECTED_FILL_LAYER,
      TOWN_SELECTED_GLOW_LAYER,
      TOWN_SELECTED_LINE_LAYER,
    ]) {
      if (map.getLayer(id)) {
        map.setLayoutProperty(id, "visibility", vis);
        map.setFilter(id, selectedFilter);
      }
    }
    // paintFor reads only constants and its arguments.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapRef, ready, current, showTownMarks, selectedTown]);

  // The pointer and hover glow over a town boundary. MapLibre checks the layer when the event
  // fires, so this works before the layer exists.
  const enabled = !!towns;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !enabled) return;
    let pointer = false;
    let hoveredId: string | null = null;
    const setHover = (next: string | null) => {
      if (next === hoveredId) return;
      hoveredId = next;
      const f = townMatch(next);
      for (const id of [TOWN_HOVER_FILL_LAYER, TOWN_HOVER_GLOW_LAYER, TOWN_HOVER_LINE_LAYER]) {
        if (map.getLayer(id)) map.setFilter(id, f);
      }
    };
    const move = (ev: maplibregl.MapLayerMouseEvent) => {
      if (!pointerAllowed()) {
        setHover(null);
        return;
      }
      const props = ev.features?.[0]?.properties;
      const slug = typeof props?.slug === "string" && props.slug ? props.slug : null;
      const geoid = typeof props?.geoid === "string" && props.geoid ? props.geoid : null;
      const hasHit = (ev.features?.length ?? 0) > 0;
      const isCurrent = !!currentRef.current && slug === currentRef.current;
      setHover(showTownMarksRef.current && hasHit && !isCurrent ? (geoid ?? slug) : null);
      const selectable = hasHit && !isCurrent && (selectAnyTownRef.current || !!slug);
      const on = selectable || (pointerAt?.(ev.point) ?? false);
      if (on === pointer) return;
      pointer = on;
      map.getCanvas().style.cursor = on ? "pointer" : "";
    };
    const leave = () => {
      setHover(null);
      if (!pointer) return;
      pointer = false;
      if (pointerAllowed()) map.getCanvas().style.cursor = "";
    };
    map.on("mousemove", TOWN_FILL_LAYER, move);
    map.on("mouseleave", TOWN_FILL_LAYER, leave);
    return () => {
      setHover(null);
      map.off("mousemove", TOWN_FILL_LAYER, move);
      map.off("mouseleave", TOWN_FILL_LAYER, leave);
    };
    // pointerAllowed and pointerAt read refs of the map; they never need a new handler.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapRef, ready, enabled]);
}
