// The ONE place per-feature color/border live. Used by both useMapEditor (Terra Draw
// draw/edit styling) and MapView.renderHarborLayers (the static layers), so a feature
// looks the same edited or displayed. Only the STATIC per-kind constants live here;
// the per-tenant brand color (harbor/approved-waters/occupied moorings) and the
// data-driven moorings case-expression stay parameters in their call sites.

export type FeatureStyle = {
  color: string;
  fillOpacity: number;
  lineWidth: number;
  lineDash?: [number, number];
};

export const FEATURE_STYLES = {
  restricted: { color: "#dc2626", fillOpacity: 0.3, lineWidth: 1 },
  "mooring-field": { color: "#16a34a", fillOpacity: 0.08, lineWidth: 2, lineDash: [2, 2] },
  // Survey display-only layers (NOT placement gates): eelgrass beds (solid teal lines,
  // distinct from the dashed-green mooring fields) + mooring blocks (small slate markers).
  eelgrass: { color: "#0d9488", fillOpacity: 0, lineWidth: 2 },
  "mooring-block": { color: "#64748b", fillOpacity: 0, lineWidth: 4 },
} as const satisfies Record<string, FeatureStyle>;

export type StyledKind = keyof typeof FEATURE_STYLES;

// The depth color ramp (shallow → deep), defined ONCE so the legend gradient roughly
// matches the server-rendered ST_ColorMap (shallow = warm red/orange = caution, deep =
// blue). Ordered shallow→deep; used as the legend's CSS gradient stops.
export const DEPTH_RAMP = ["#b91c1c", "#f97316", "#fde047", "#22c55e", "#0ea5e9", "#1e3a8a"] as const;

// depthRampGradient builds the CSS `linear-gradient(...)` string (left = shallow) for the
// depth legend bar.
export function depthRampGradient(): string {
  return `linear-gradient(to right, ${DEPTH_RAMP.join(", ")})`;
}

// Terra Draw select-mode handle styling (shared look for every edited polygon). The
// polygon fill/outline color is the per-tenant brand, passed in.
export function selectModeStyles(brand: string) {
  return {
    selectedPolygonColor: brand,
    selectedPolygonFillOpacity: 0.08,
    selectedPolygonOutlineColor: brand,
    selectedPolygonOutlineWidth: 2,
    selectionPointColor: "#ffffff",
    selectionPointOutlineColor: brand,
    selectionPointOutlineWidth: 2,
    selectionPointWidth: 7,
    midPointColor: "#f97316",
    midPointOutlineColor: "#ffffff",
    midPointOutlineWidth: 1,
    midPointWidth: 5,
  };
}

// Terra Draw select-mode flags, keyed by feature `mode` (Terra Draw 1.x reads
// this.flags[feature.mode]). Polygons get vertex drag + pull-and-morph midpoints +
// vertex delete; points get whole-feature drag (midpoints are inert for a point).
export function selectModeFlags(geometry: "polygon" | "point") {
  if (geometry === "point") {
    return { point: { feature: { draggable: true } } };
  }
  return {
    polygon: {
      feature: {
        draggable: true,
        coordinates: { midpoints: { draggable: true }, draggable: true, deletable: true },
      },
    },
  };
}
