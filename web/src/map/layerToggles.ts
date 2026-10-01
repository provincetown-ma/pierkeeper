import type maplibregl from "maplibre-gl";
import type { MapData } from "./useMapData";
import { FEATURE_STYLES, depthRampGradient, HIDDEN_MOORING_STATUSES, MOORING_STATUS_COLORS } from "./featureStyles";
import { loadLayerPrefs, saveLayerPref, layerVisible } from "./layerPrefs";

// The mooring layers a "show expired & derelict" filter governs (the dot, its label, and its
// faint swing circles — so a hidden mooring hides entirely).
export const MOORING_FILTER_LAYERS = ["moorings-pt", "moorings-label", "mooring-circles-fill", "mooring-circles-line"] as const;

// hasHiddenStatusMoorings reports whether the /map data carries ANY expired/removed/derelict
// mooring — the data-driven gate for showing the "Show expired & derelict" toggle (mirrors the
// `present(data)` pattern; effectively admin-only, since the public read excludes those statuses).
// Pure (no MapLibre), so it's the unit-testable core.
export function hasHiddenStatusMoorings(data: MapData): boolean {
  const features = (data.moorings as { features?: { properties?: { status?: unknown } }[] } | undefined)?.features ?? [];
  const hidden: readonly string[] = HIDDEN_MOORING_STATUSES;
  return features.some((f) => hidden.includes(String(f.properties?.status ?? "")));
}

// mooringStatusFilter builds the MapLibre filter expression for the mooring layers. When
// `showHidden` is false (default), it EXCLUDES the expired/removed/derelict statuses; when true,
// it returns null (no filter → every mooring shows). expired_reserved is never filtered (it's a
// held spot, always shown). Pure + unit-tested.
export function mooringStatusFilter(showHidden: boolean): unknown[] | null {
  if (showHidden) return null;
  // ["!", ["in", ["get","status"], ["literal", [...hidden]]]]
  return ["!", ["in", ["get", "status"], ["literal", [...HIDDEN_MOORING_STATUSES]]]];
}

// applyMooringStatusFilter sets/clears the filter on every mooring layer present on the map.
export function applyMooringStatusFilter(map: maplibregl.Map, showHidden: boolean): void {
  const filter = mooringStatusFilter(showHidden);
  for (const id of MOORING_FILTER_LAYERS) {
    if (map.getLayer(id)) map.setFilter(id, filter as maplibregl.FilterSpecification | null);
  }
}

// A toggle group = one user-facing checkbox that controls one or more MapLibre layers,
// plus a `swatch` that previews the layer's map color (so the panel doubles as a legend).
// `layers` lists every layer id in the group; `present(data)` decides whether the group
// has any data to show — only groups that pass render a row.
export type ToggleGroup = {
  key: "harbor" | "restricted" | "mooring-fields" | "moorings" | "available" | "depth" | "sonar" | "eelgrass" | "mooring-blocks";
  label: string;
  layers: string[];
  present: (data: MapData) => boolean;
  // swatch: how to draw the little color chip. `brand` uses the per-tenant brand color.
  swatch: { kind: "outline" | "fill" | "dash" | "dot" | "gradient"; color?: string; brand?: boolean };
  // defaultVisible: whether the group starts on when the person has not chosen. Absent = on.
  defaultVisible?: (ctx: { admin: boolean }) => boolean;
};

// groupDefaultVisible says whether a group starts on for this viewer (before any saved choice).
export function groupDefaultVisible(g: ToggleGroup, admin: boolean): boolean {
  return g.defaultVisible ? g.defaultVisible({ admin }) : true;
}

function fcCount(v: unknown): number {
  return ((v as { features?: unknown[] } | undefined)?.features ?? []).length;
}

// The full catalog of toggleable layer groups (declared once), in render order. Survey
// display layers (depth/eelgrass/mooring-blocks) come last so they read as a distinct group
// below the core harbor layers.
export const LAYER_TOGGLE_GROUPS: ToggleGroup[] = [
  { key: "harbor", label: "Harbor", layers: ["harbor-line", "approved-fill"], present: (d) => fcCount(d.harbors) > 0, swatch: { kind: "outline", brand: true } },
  { key: "restricted", label: "Restricted zones", layers: ["restricted-fill", "restricted-line"], present: (d) => fcCount(d.restrictedAreas) > 0, swatch: { kind: "fill", color: FEATURE_STYLES.restricted.color } },
  { key: "mooring-fields", label: "Mooring fields", layers: ["mooring-field-fill", "mooring-field-line"], present: (d) => fcCount(d.mooringFields) > 0, swatch: { kind: "dash", color: FEATURE_STYLES["mooring-field"].color } },
  { key: "moorings", label: "Moorings", layers: ["moorings-pt", "moorings-label", "mooring-circles-fill", "mooring-circles-line"], present: (d) => fcCount(d.moorings) > 0, swatch: { kind: "dot", brand: true } },
  // What residents can apply for (from /inventory/available). On for the public, off for an
  // admin, who uses the map to manage the harbor.
  { key: "available", label: "Available", layers: ["inventory-groups-pt", "inventory-groups-label", "inventory-units-pt", "inventory-units-label"], present: (d) => fcCount(d.inventoryGroups) > 0 || fcCount(d.inventoryUnits) > 0, swatch: { kind: "dot", color: "#16a34a" }, defaultVisible: ({ admin }) => !admin },
  { key: "depth", label: "Depth", layers: ["depth-raster"], present: (d) => d.settings.hasDepthSurvey === true, swatch: { kind: "gradient" } },
  { key: "sonar", label: "Sonar", layers: ["sonar-raster"], present: (d) => d.settings.hasSonarSurvey === true, swatch: { kind: "fill", color: "#64748b" } },
  { key: "eelgrass", label: "Eelgrass", layers: ["eelgrass-line"], present: (d) => fcCount(d.eelgrass) > 0, swatch: { kind: "outline", color: FEATURE_STYLES.eelgrass.color } },
  { key: "mooring-blocks", label: "Mooring blocks", layers: ["mooring-blocks-pt"], present: (d) => fcCount(d.mooringBlocks) > 0, swatch: { kind: "dot", color: FEATURE_STYLES["mooring-block"].color } },
];

// presentToggleGroups returns just the groups that have data — the rows the panel renders.
// Pure (no MapLibre), so it's the unit-testable core.
export function presentToggleGroups(data: MapData): ToggleGroup[] {
  return LAYER_TOGGLE_GROUPS.filter((g) => g.present(data));
}

// swatchEl builds the little color chip for a group, previewing how the layer looks on the map.
function swatchEl(g: ToggleGroup, brand: string): HTMLElement {
  const s = document.createElement("span");
  s.style.flex = "0 0 auto";
  s.style.width = "13px";
  s.style.height = "13px";
  s.style.display = "inline-block";
  const color = g.swatch.brand ? brand : (g.swatch.color ?? "#94a3b8");
  switch (g.swatch.kind) {
    case "gradient":
      s.style.background = depthRampGradient();
      s.style.borderRadius = "3px";
      break;
    case "dot":
      s.style.background = color;
      s.style.borderRadius = "999px";
      break;
    case "fill":
      s.style.background = color;
      s.style.opacity = "0.55";
      s.style.border = `1px solid ${color}`;
      s.style.borderRadius = "3px";
      break;
    case "dash":
      s.style.border = `1.5px dashed ${color}`;
      s.style.borderRadius = "3px";
      break;
    case "outline":
    default:
      s.style.border = `2px solid ${color}`;
      s.style.borderRadius = "3px";
      break;
  }
  return s;
}

// Feather "layers" glyph for the collapsed button.
const LAYERS_ICON =
  '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>';

// addLayerToggles mounts a "Map layers" panel (one row per data-bearing layer group, each
// with a color swatch + checkbox) as a MapLibre control in the top-right control stack,
// styled to match the app's overlay cards. Toggling a checkbox flips every layer in its
// group via setLayoutProperty(visibility); all groups start visible. The panel is
// COLLAPSIBLE — a small layers-icon button expands it; it starts collapsed on narrow
// (mobile) viewports so it doesn't crowd the screen. onDepthToggle bridges the Depth
// checkbox state to React so the depth legend shows only while Depth is on.
// newToggleGroups returns the groups that now have data but have no row yet, in catalog order.
// The control calls it when the data changes, so a layer whose data arrives late (the
// "Available" layer) still gets its row. Pure, so it is unit-tested.
export function newToggleGroups(data: MapData, shown: ReadonlySet<string>): ToggleGroup[] {
  return presentToggleGroups(data).filter((g) => !shown.has(g.key));
}

// LayerToggles is the handle addLayerToggles returns: refresh(data) adds the rows of groups
// whose data arrived after the map loaded.
// `admin` updates who is viewing (the sign-in check can end after the map loads).
export type LayerToggles = { refresh: (data: MapData, admin?: boolean) => void };

export function addLayerToggles(
  map: maplibregl.Map,
  opts: { data: MapData; brand?: string; admin?: boolean; onDepthToggle?: (visible: boolean) => void } = { data: {} as MapData },
): LayerToggles {
  const groups = presentToggleGroups(opts.data);
  // The "show expired & derelict" toggle is data-driven: only when the read actually contains a
  // hidden-status mooring (effectively admin-only — the public read excludes those statuses).
  const showExpiredToggle = hasHiddenStatusMoorings(opts.data);
  const brand = opts.brand ?? "#0f172a";
  // Hidden statuses are hidden by default even for admins; the toggle reveals them.
  if (showExpiredToggle) applyMooringStatusFilter(map, false);

  const root = document.createElement("div");
  root.className = "maplibregl-ctrl";

  // Collapsed form: a single icon button styled like the other map controls (e.g. satellite).
  const collapsed = document.createElement("div");
  collapsed.className = "maplibregl-ctrl-group";
  const iconBtn = document.createElement("button");
  iconBtn.type = "button";
  iconBtn.title = "Map layers";
  iconBtn.setAttribute("aria-label", "Show map layers");
  iconBtn.innerHTML = LAYERS_ICON;
  iconBtn.style.display = "flex";
  iconBtn.style.alignItems = "center";
  iconBtn.style.justifyContent = "center";
  iconBtn.style.color = "#334155";
  collapsed.appendChild(iconBtn);
  root.appendChild(collapsed);

  // Expanded form: the full card.
  const wrap = document.createElement("div");
  wrap.style.background = "rgba(255,255,255,0.95)";
  wrap.style.borderRadius = "12px";
  wrap.style.boxShadow = "0 4px 14px rgba(15,23,42,0.18)";
  wrap.style.padding = "9px 11px";
  wrap.style.font = "12px/1.45 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif";
  wrap.style.color = "#334155";
  root.appendChild(wrap);

  // Header doubles as the collapse control (tap to hide the panel back to the icon).
  const header = document.createElement("button");
  header.type = "button";
  header.setAttribute("aria-label", "Hide map layers");
  header.style.display = "flex";
  header.style.alignItems = "center";
  header.style.justifyContent = "space-between";
  header.style.gap = "10px";
  header.style.width = "100%";
  header.style.padding = "0";
  header.style.margin = "0 0 6px";
  header.style.background = "none";
  header.style.border = "none";
  header.style.cursor = "pointer";
  const headerLabel = document.createElement("span");
  headerLabel.textContent = "Map layers";
  headerLabel.style.fontSize = "10px";
  headerLabel.style.fontWeight = "700";
  headerLabel.style.letterSpacing = "0.06em";
  headerLabel.style.textTransform = "uppercase";
  headerLabel.style.color = "#94a3b8";
  const chevron = document.createElement("span");
  chevron.innerHTML =
    '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="18 15 12 9 6 15"/></svg>';
  chevron.style.color = "#cbd5e1";
  chevron.style.display = "flex";
  header.appendChild(headerLabel);
  header.appendChild(chevron);
  wrap.appendChild(header);

  // Collapse/expand wiring. Starts collapsed on narrow (mobile) viewports.
  const setCollapsed = (c: boolean) => {
    collapsed.style.display = c ? "" : "none";
    wrap.style.display = c ? "none" : "block";
  };
  iconBtn.onclick = () => setCollapsed(false);
  header.onclick = () => setCollapsed(true);
  const isMobile = typeof window !== "undefined" && window.innerWidth < 768;
  setCollapsed(isMobile);

  // The group rows go in their own box, so a row added later stays above the
  // "show expired" row.
  const rowsBox = document.createElement("div");
  wrap.appendChild(rowsBox);
  const shown = new Set<string>();
  let admin = opts.admin ?? false;

  const addRow = (g: ToggleGroup) => {
    shown.add(g.key);
    // Restore the group's saved visibility (persisted per-browser), else its default.
    const prefs = loadLayerPrefs();
    const row = document.createElement("label");
    row.style.display = "flex";
    row.style.alignItems = "center";
    row.style.gap = "8px";
    row.style.cursor = "pointer";
    row.style.whiteSpace = "nowrap";
    row.style.padding = "2px 0";

    const visible = layerVisible(prefs, g.key, groupDefaultVisible(g, admin)); // saved choice, else the default
    const applyVisibility = (vis: boolean) => {
      const v = vis ? "visible" : "none";
      for (const id of g.layers) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", v);
      if (g.key === "depth") opts.onDepthToggle?.(vis);
    };

    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = visible;
    cb.style.cursor = "pointer";
    cb.style.margin = "0";
    cb.style.accentColor = brand;
    // Apply the restored state to the map up front (layers are added visible by applyData;
    // this hides any the user had turned off, and seeds the depth legend's on/off state).
    applyVisibility(visible);
    cb.onchange = () => {
      applyVisibility(cb.checked);
      saveLayerPref(g.key, cb.checked);
    };

    const text = document.createElement("span");
    text.textContent = g.label;
    text.style.flex = "1 1 auto";

    row.appendChild(cb);
    row.appendChild(swatchEl(g, brand));
    row.appendChild(text);
    // Keep catalog order: a late row goes before the first row that comes after it.
    const order = (k: string | undefined) => LAYER_TOGGLE_GROUPS.findIndex((x) => x.key === k);
    row.dataset.key = g.key;
    const next = Array.from(rowsBox.children).find((el) => order((el as HTMLElement).dataset.key) > order(g.key));
    rowsBox.insertBefore(row, next ?? null);
  };
  for (const g of groups) addRow(g);

  // "Show expired & derelict" — toggles a MapLibre filter on the mooring layers rather than a
  // layer's visibility (hidden statuses off by default; expired_reserved always shown). Surfaced
  // only when the data contains a hidden-status mooring (admin-only in practice).
  if (showExpiredToggle) {
    const row = document.createElement("label");
    row.style.display = "flex";
    row.style.alignItems = "center";
    row.style.gap = "8px";
    row.style.cursor = "pointer";
    row.style.whiteSpace = "nowrap";
    row.style.padding = "2px 0";
    row.style.marginTop = "4px";
    row.style.borderTop = "1px solid #f1f5f9";
    row.style.paddingTop = "6px";

    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = false; // hidden by default
    cb.style.cursor = "pointer";
    cb.style.margin = "0";
    cb.style.accentColor = brand;
    cb.onchange = () => applyMooringStatusFilter(map, cb.checked);

    const text = document.createElement("span");
    text.textContent = "Show expired & derelict";
    text.style.flex = "1 1 auto";

    row.appendChild(cb);
    row.appendChild(swatchEl({ swatch: { kind: "dot", color: MOORING_STATUS_COLORS.expired } } as ToggleGroup, brand));
    row.appendChild(text);
    wrap.appendChild(row);
  }

  // The control goes on the map only once it has a row (a map with nothing to toggle shows no panel).
  let mounted = false;
  const mount = () => {
    if (mounted || (shown.size === 0 && !showExpiredToggle)) return;
    mounted = true;
    map.addControl({ onAdd: () => root, onRemove: () => root.remove() }, "top-right");
  };
  mount();
  return {
    refresh(data: MapData, nowAdmin?: boolean) {
      if (nowAdmin !== undefined) admin = nowAdmin;
      for (const g of newToggleGroups(data, shown)) addRow(g);
      mount();
    },
  };
}
