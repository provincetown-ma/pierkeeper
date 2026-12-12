// The ONE place per-feature color/border live. Used by both useMapEditor (Terra Draw
// draw/edit styling) and harborLayers.renderHarborLayers (the static layers), so a feature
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
  // Active area-mode permit types (designated zones or points on the map).
  "permit-area": { color: "#7c3aed", fillOpacity: 0.16, lineWidth: 2 },
  // Survey display-only layers (NOT placement gates): eelgrass beds (solid teal lines,
  // distinct from the dashed-green mooring fields) + mooring blocks (small slate markers).
  eelgrass: { color: "#0d9488", fillOpacity: 0, lineWidth: 2 },
  "mooring-block": { color: "#64748b", fillOpacity: 0, lineWidth: 4 },
} as const satisfies Record<string, FeatureStyle>;

// 3D waterfront structure kinds -> default fill colors and labels. Used by harborLayers
// (fill-extrusion paint and click popups) and layerToggles (Structures legend swatch).
export const STRUCTURE_KIND_COLORS = {
  pier_deck: "#9ca3af",
  finger_pier: "#a8a29e",
  floating_dock: "#64748b",
  wave_attenuator: "#475569",
  building: "#cbd5e1",
  other: "#94a3b8",
} as const;

export type WaterfrontStructureKind = keyof typeof STRUCTURE_KIND_COLORS;

export const STRUCTURE_KIND_LABELS: Record<WaterfrontStructureKind, string> = {
  pier_deck: "Pier deck",
  finger_pier: "Finger pier",
  floating_dock: "Floating dock",
  wave_attenuator: "Wave attenuator",
  building: "Building",
  other: "Other",
};

export const STRUCTURE_OUTLINE_COLOR = "#334155";

export function structureKindLabel(kind: unknown): string {
  const key = String(kind ?? "");
  return key in STRUCTURE_KIND_LABELS
    ? STRUCTURE_KIND_LABELS[key as WaterfrontStructureKind]
    : STRUCTURE_KIND_LABELS.other;
}

export type StyledKind = keyof typeof FEATURE_STYLES;

// The towns of the map of the region (useTownLayers). A town that uses PierKeeper (it has a
// slug) is filled and outlined in its own brand color. Every other town has a thin slate line
// and a fill that is nearly transparent: the eye does not see it, but it still takes clicks.
export const TOWN_STYLES = {
  // The fill of a linked town: 0.25 to zoom 10, then it fades to 0.06 at zoom 12, where the
  // town's harbor draws on the root map, so the tint does not hide its approved waters.
  linkedFillOpacity: 0.25,
  linkedFillOpacityNear: 0.06,
  linkedLineWidth: 2,
  // The color of a linked town whose brand color is missing or not a color.
  linkedFallback: "#0f172a",
  otherFill: "#64748b",
  otherFillOpacity: 0.01,
  otherLine: "#94a3b8",
  otherLineWidth: 0.75,
} as const;

// Tideline quiet town boundary outlines, hover glow, and selection highlight (useTownLayers).
export const TIDELINE_TOWN_OUTLINES = {
  activeLineWidth: 1.5,
  activeLineOpacity: 0.75,
  listedLineColor: "#94a3b8",
  listedLineWidth: 0.75,
  listedLineOpacity: 0.45,
  hiddenFill: "#64748b",
  hiddenFillOpacity: 0.14,
  hiddenLineColor: "#94a3b8",
  hiddenLineWidth: 0.5,
  hiddenLineOpacity: 0.25,
  hoverFill: "#38bdf8",
  hoverFillOpacity: 0.08,
  hoverGlow: "#38bdf8",
  hoverGlowWidth: 8,
  hoverGlowBlur: 5,
  hoverGlowOpacity: 0.35,
  hoverLine: "#38bdf8",
  hoverLineWidth: 1.5,
  hoverLineOpacity: 0.85,
  selectedFill: "#C8197C",
  selectedFillOpacity: 0.08,
  selectedGlow: "#C8197C",
  selectedGlowWidth: 8,
  selectedGlowBlur: 5,
  selectedGlowOpacity: 0.4,
  selectedLine: "#C8197C",
  selectedLineWidth: 2,
  selectedLineOpacity: 0.95,
} as const;

// The factor of the opacity of another town's harbor on a town's own map. Every fill, line,
// circle and label of a faded harbor draws at its normal opacity times this factor, so the own
// harbor reads clearly brighter. 0.5 keeps the other harbor easy to read. The current town's
// outline is stronger than the outlines of the other towns, and no town fill tints the water.
export const OTHER_TOWN_FADE = 0.5;
// The time, in milliseconds, that a town takes to fade or brighten when the current town changes.
// It is the paint transition of the map style (basemap.ts), so MapLibre animates each
// setPaintProperty of an opacity.
export const TOWN_FADE_MS = 300;
export const TOWN_CURRENT_LINE_WIDTH = 3;
export const TOWN_OTHER_LINE_WIDTH = 1.5;

// Spot polygon colors (harborLayers `inventory-unit-areas-*`), green when open and blue when taken.
export const SPOT_POLYGON_COLORS = {
  open: "#16a34a",
  taken: "#2563eb",
  openStroke: "#15803d",
  takenStroke: "#1d4ed8",
} as const;

// Mooring status → color, defined ONCE so the map dots (harborLayers `moorings-pt`), the click
// popup status pill, and the Harbor legend all agree. The `default` is the fallback when a
// mooring's `status` isn't exposed (e.g. the `fully_hidden` ownership policy) — slate.
export const MOORING_STATUS_COLORS = {
  available: "#22c55e", // green
  applied_for: "#f59e0b", // amber
  assigned: "#2563eb", // blue
  inactive: "#94a3b8", // slate
  expired_reserved: "#f97316", // orange — held during the renewal grace (public)
  expired: "#9ca3af", // muted gray — lapsed permit (visible on visitor and admin maps)
  removed: "#6b7280", // darker gray — physically removed (visible on visitor and admin maps)
  derelict: "#7c2d12", // dark red/brown — derelict (visible on visitor and admin maps)
  default: "#64748b", // slate — status absent/unknown
} as const;

export type MooringStatus = keyof typeof MOORING_STATUS_COLORS;

export type MooringMarkerShape = "ring" | "dot" | "ringed-dot" | "small-ring" | "warning-dot";

export type MooringMarkerStyle = {
  fill: string;
  stroke: string;
  strokeWidth: number;
  radius: number;
  shape: MooringMarkerShape;
};

// Shape + color cues for each mooring status (color is never the only signal).
// Open rings distinguish available/inactive/expired/removed spots from filled occupied/pending dots,
// and derelict moorings carry a red warning ring.
export const MOORING_STATUS_MARKERS: Record<MooringStatus, MooringMarkerStyle> = {
  available: { fill: "#ffffff", stroke: MOORING_STATUS_COLORS.available, strokeWidth: 2.5, radius: 6.5, shape: "ring" },
  applied_for: { fill: MOORING_STATUS_COLORS.applied_for, stroke: "#ffffff", strokeWidth: 2, radius: 7, shape: "dot" },
  assigned: { fill: MOORING_STATUS_COLORS.assigned, stroke: "#ffffff", strokeWidth: 2, radius: 7, shape: "dot" },
  inactive: { fill: "#ffffff", stroke: MOORING_STATUS_COLORS.inactive, strokeWidth: 2, radius: 6, shape: "ring" },
  expired_reserved: { fill: MOORING_STATUS_COLORS.expired_reserved, stroke: "#ffffff", strokeWidth: 2, radius: 7, shape: "ringed-dot" },
  expired: { fill: "#ffffff", stroke: MOORING_STATUS_COLORS.expired, strokeWidth: 2, radius: 6, shape: "ring" },
  removed: { fill: "#f8fafc", stroke: MOORING_STATUS_COLORS.removed, strokeWidth: 1.5, radius: 5, shape: "small-ring" },
  derelict: { fill: MOORING_STATUS_COLORS.derelict, stroke: "#dc2626", strokeWidth: 2.5, radius: 7.5, shape: "warning-dot" },
  default: { fill: MOORING_STATUS_COLORS.default, stroke: "#ffffff", strokeWidth: 2, radius: 7, shape: "dot" },
};

// mooringStatusColor resolves a (possibly absent/unknown) status to its color, falling back
// to the `default`. Shared by the popup pill so the color logic lives once.
export function mooringStatusColor(status: unknown): string {
  const key = String(status ?? "");
  return key in MOORING_STATUS_COLORS && key !== "default"
    ? MOORING_STATUS_COLORS[key as MooringStatus]
    : MOORING_STATUS_COLORS.default;
}

export function mooringMarkerStyle(status: unknown): MooringMarkerStyle {
  const key = String(status ?? "");
  return key in MOORING_STATUS_MARKERS && key !== "default"
    ? MOORING_STATUS_MARKERS[key as MooringStatus]
    : MOORING_STATUS_MARKERS.default;
}

export const MOORING_PHYSICAL_STATE_LABELS = {
  unknown: "Unknown",
  planned: "Planned",
  set_in_service: "Set in service",
  out_of_water: "Out of water",
  damaged: "Damaged",
  derelict: "Derelict",
  removed: "Removed",
} as const;

export type MooringPhysicalState = keyof typeof MOORING_PHYSICAL_STATE_LABELS;

export const MOORING_PHYSICAL_STATE_OPTIONS = [
  "unknown",
  "planned",
  "set_in_service",
  "out_of_water",
  "damaged",
  "derelict",
  "removed",
] as const satisfies readonly MooringPhysicalState[];

export function mooringPhysicalStateLabel(state: unknown): string | null {
  const key = String(state ?? "");
  return key in MOORING_PHYSICAL_STATE_LABELS
    ? MOORING_PHYSICAL_STATE_LABELS[key as MooringPhysicalState]
    : null;
}

// mooringMarkerText builds the two-line on-map label for a mooring marker:
//   line 1 = the mooring number/name + the permit-holder's name (e.g. "Mooring 12 - Pete Whinn")
//   line 2 = the boat name + length (e.g. "Sea Breeze · 24 ft")
// The holder + boat lines are only present for ASSIGNED moorings (the only state where those
// fields are exposed); unoccupied moorings render the bare label. Pure (no MapLibre) so it's
// unit-tested; the symbol layer in harborLayers reads the result off each feature's `markerText`.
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

// EXPIRED_DERELICT_MOORING_STATUSES are the lapsed/retired statuses that the optional
// "Show expired & derelict" map filter can hide. Both visitor and admin maps show them by default.
export const EXPIRED_DERELICT_MOORING_STATUSES = ["expired", "removed", "derelict"] as const;
export const HIDDEN_MOORING_STATUSES = EXPIRED_DERELICT_MOORING_STATUSES;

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

// PATON station statuses -> Tideline shape-plus-color encoding.
// Chart magenta (#C8197C) marks only items needing action: off_station, missing, damaged.
export const PATON_STATUS_COLORS = {
  on_station: "#0D1B1E", // Tideline Abyss
  off_station: "#C8197C", // Chart magenta
  missing: "#C8197C", // Chart magenta
  damaged: "#C8197C", // Chart magenta
  unchecked: "#3F5157", // Tideline Slate
} as const;

export type PatonStatus = keyof typeof PATON_STATUS_COLORS;

export const PATON_STATUS_LABELS: Record<PatonStatus, string> = {
  on_station: "On station",
  off_station: "Off station",
  missing: "Missing",
  damaged: "Damaged",
  unchecked: "Unchecked",
};

export const PATON_CHECK_STATUSES = ["on_station", "off_station", "missing", "damaged"] as const;
export type PatonCheckStatus = (typeof PATON_CHECK_STATUSES)[number];

export type PatonMarkerShape = "diamond" | "alert-diamond" | "open-diamond" | "alert-triangle" | "outline-diamond";

export type PatonMarkerStyle = {
  fill: string;
  stroke: string;
  shape: PatonMarkerShape;
  glyph: string;
};

export const PATON_STATUS_MARKERS: Record<PatonStatus, PatonMarkerStyle> = {
  on_station: { fill: "#0D1B1E", stroke: "#FBFCFB", shape: "diamond", glyph: "◆" },
  off_station: { fill: "#C8197C", stroke: "#FBFCFB", shape: "alert-diamond", glyph: "◆" },
  missing: { fill: "#FBFCFB", stroke: "#C8197C", shape: "open-diamond", glyph: "◇" },
  damaged: { fill: "#C8197C", stroke: "#0D1B1E", shape: "alert-triangle", glyph: "▲" },
  unchecked: { fill: "#FBFCFB", stroke: "#3F5157", shape: "outline-diamond", glyph: "◇" },
};

export const PATON_STRUCTURE_TYPES = [
  "Can",
  "Nun",
  "Pillar",
  "Spar",
  "Spherical",
  "Daybeacon",
  "Pile",
  "Other",
] as const;

export function patonStatusValue(status: unknown): PatonStatus {
  const key = String(status ?? "");
  return key in PATON_STATUS_COLORS ? (key as PatonStatus) : "unchecked";
}

export function patonIsAlertStatus(status: unknown): boolean {
  const s = patonStatusValue(status);
  return s === "off_station" || s === "missing" || s === "damaged";
}

export function patonStatusLabel(status: unknown): string {
  return PATON_STATUS_LABELS[patonStatusValue(status)];
}

export function patonMarkerStyle(status: unknown): PatonMarkerStyle {
  return PATON_STATUS_MARKERS[patonStatusValue(status)];
}

export function patonMarkerText(props: Record<string, unknown>): string {
  const name = (typeof props.aidName === "string" && props.aidName.trim()) || "PATON";
  const llnr = typeof props.llnrOrLocalId === "string" ? props.llnrOrLocalId.trim() : "";
  const status = patonStatusValue(props.latestStatus);
  const line1 = llnr ? `${name} (${llnr})` : name;
  return patonIsAlertStatus(status) ? `${line1}\n${patonStatusLabel(status)}` : line1;
}

// The depth color ramp (shallow → deep), defined ONCE so the legend gradient matches the
// server-composited tiles (shallow = warm red/orange = caution, deep = blue). Ordered
// shallow→deep; used as the legend's CSS gradient stops. These are the 6 palette-B stops the
// Go compositor interpolates (internal/spatial/depthrender.go depthPalette) — the server then
// allocates this spectrum NON-linearly across depth (10% to 1–5 ft, 85% to the 5–25 ft mooring
// band, 5% beyond 25 ft); the legend's depth ticks (DepthLegend) show that allocation.
export const DEPTH_RAMP = ["#d73027", "#fc8d59", "#fee090", "#91bfdb", "#4575b4", "#313695"] as const;

// depthRampGradient builds the CSS `linear-gradient(...)` string (left = shallow) for the
// depth legend bar.
export function depthRampGradient(): string {
  return `linear-gradient(to right, ${DEPTH_RAMP.join(", ")})`;
}

// INTERTIDAL_CROSSHATCH is the CSS for the drying-area legend swatch — the server bakes the same
// tan + dark-brown crosshatch into tiles where the low-tide depth ≤ 0 (intertidal / drying).
export const INTERTIDAL_CROSSHATCH = {
  backgroundColor: "#cbb994",
  backgroundImage:
    "repeating-linear-gradient(45deg, rgba(74,52,24,.7) 0 2px, transparent 2px 6px), repeating-linear-gradient(-45deg, rgba(74,52,24,.7) 0 2px, transparent 2px 6px)",
} as const;

// DEPTH_BAND_M are the fixed physical depth breakpoints (metres) the server uses to allocate the
// spectrum, mirrored here so the legend's ticks line up with the rendered ramp. floor = 1 ft (ramp
// shallow edge), mooringLo = 5 ft (10% mark), mooringHi = 25 ft (95% mark).
export const DEPTH_BAND_M = { floor: 0.3048, mooringLo: 1.524, mooringHi: 7.62 } as const;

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

/** The options of Terra Draw's select mode: the brand-colored handles and the per-geometry
 *  flags. Both geometries are declared so a point feature (mode "point") is draggable too.
 *  useMapEditor passes this to TerraDrawSelectMode; terraDrawOptions.test.ts builds the real
 *  mode with it, so a Terra Draw upgrade that rejects an option fails a test. */
export function selectModeOptions(brand: string) {
  return {
    styles: selectModeStyles(brand),
    flags: { ...selectModeFlags("polygon"), ...selectModeFlags("point") },
  };
}
