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

// Mooring status → color, defined ONCE so the map dots (MapView `moorings-pt`), the click
// popup status pill, and the Harbor legend all agree. The `default` is the fallback when a
// mooring's `status` isn't exposed (e.g. the `fully_hidden` ownership policy) — slate.
export const MOORING_STATUS_COLORS = {
  available: "#22c55e", // green
  applied_for: "#f59e0b", // amber
  assigned: "#2563eb", // blue
  inactive: "#94a3b8", // slate
  expired_reserved: "#f97316", // orange — held during the renewal grace (still public)
  expired: "#9ca3af", // muted gray — lapsed permit (admin-only, behind the show-expired toggle)
  removed: "#6b7280", // darker gray — physically removed (admin-only)
  derelict: "#7c2d12", // dark red/brown — derelict (admin-only)
  default: "#64748b", // slate — status absent/unknown
} as const;

export type MooringStatus = keyof typeof MOORING_STATUS_COLORS;

// mooringStatusColor resolves a (possibly absent/unknown) status to its color, falling back
// to the `default`. Shared by the popup pill so the color logic lives once.
export function mooringStatusColor(status: unknown): string {
  const key = String(status ?? "");
  return key in MOORING_STATUS_COLORS && key !== "default"
    ? MOORING_STATUS_COLORS[key as MooringStatus]
    : MOORING_STATUS_COLORS.default;
}

// mooringMarkerText builds the two-line on-map label for a mooring marker:
//   line 1 = the mooring number/name + the permit-holder's name (e.g. "Mooring 12 - Pete Whinn")
//   line 2 = the boat name + length (e.g. "Sea Breeze · 24 ft")
// The holder + boat lines are only present for ASSIGNED moorings (the only state where those
// fields are exposed); unoccupied moorings render the bare label. Pure (no MapLibre) so it's
// unit-tested; the symbol layer in MapView reads the result off each feature's `markerText`.
export function mooringMarkerText(props: Record<string, unknown>): string {
  let line1 = (typeof props.label === "string" && props.label.trim()) || "Mooring";
  let line2 = "";
  if (props.status === "assigned") {
    const holder = typeof props.holderName === "string" ? props.holderName.trim() : "";
    if (holder) line1 = `${line1} - ${holder}`;
    const vessel = typeof props.vesselName === "string" ? props.vesselName.trim() : "";
    const loa = props.vesselLoaFt;
    if (vessel) {
      line2 = typeof loa === "number" && loa > 0 ? `${vessel} · ${loa} ft` : vessel;
    }
  }
  return line2 ? `${line1}\n${line2}` : line1;
}

// Human label for a mooring status (for the popup pill + legend).
export const MOORING_STATUS_LABELS: Record<MooringStatus, string> = {
  available: "Available",
  applied_for: "Applied for",
  assigned: "Assigned",
  inactive: "Inactive",
  expired_reserved: "Expired – reserved",
  expired: "Expired",
  removed: "Removed",
  derelict: "Derelict",
  default: "Mooring",
};

// HIDDEN_MOORING_STATUSES are the expiration statuses the public map never shows; on the admin
// map they're hidden by default and revealed by the "Show expired & derelict" toggle.
export const HIDDEN_MOORING_STATUSES = ["expired", "removed", "derelict"] as const;

// MOORING_STATUS_OPTIONS is the full set of statuses the HM may assign in the harbor editor's
// mooring status selector (so they can mark a mooring Removed/Derelict or re-list it Available).
// "default" is not a real status (it's the absent-status color fallback), so it's excluded.
export const MOORING_STATUS_OPTIONS = [
  "available",
  "applied_for",
  "assigned",
  "inactive",
  "expired_reserved",
  "expired",
  "removed",
  "derelict",
] as const;

// The depth color ramp (shallow → deep), defined ONCE so the legend gradient roughly
// matches the server-rendered ST_ColorMap (shallow = warm red/orange = caution, deep =
// blue). Ordered shallow→deep; used as the legend's CSS gradient stops.
// Exactly the server's depthColorMap RdYlBu 5 stops (rgb 215,48,39 → 49,54,149) so the legend
// reads true against the rendered tiles — shallow red → deep dark-blue, no green mid-stop.
export const DEPTH_RAMP = ["#d73027", "#fc8d59", "#ffffbf", "#91bfdb", "#313695"] as const;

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
