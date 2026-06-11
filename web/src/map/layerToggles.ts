import type maplibregl from "maplibre-gl";
import type { MapData } from "./useMapData";
import { FEATURE_STYLES, depthRampGradient } from "./featureStyles";

// A toggle group = one user-facing checkbox that controls one or more MapLibre layers,
// plus a `swatch` that previews the layer's map color (so the panel doubles as a legend).
// `layers` lists every layer id in the group; `present(data)` decides whether the group
// has any data to show — only groups that pass render a row.
export type ToggleGroup = {
  key: "harbor" | "restricted" | "mooring-fields" | "moorings" | "depth" | "eelgrass" | "mooring-blocks";
  label: string;
  layers: string[];
  present: (data: MapData) => boolean;
  // swatch: how to draw the little color chip. `brand` uses the per-tenant brand color.
  swatch: { kind: "outline" | "fill" | "dash" | "dot" | "gradient"; color?: string; brand?: boolean };
};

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
  { key: "moorings", label: "Moorings", layers: ["moorings-pt", "mooring-circles-fill", "mooring-circles-line"], present: (d) => fcCount(d.moorings) > 0, swatch: { kind: "dot", brand: true } },
  { key: "depth", label: "Depth", layers: ["depth-raster"], present: (d) => d.settings.hasDepthSurvey === true, swatch: { kind: "gradient" } },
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

// addLayerToggles mounts a "Map layers" panel (one row per data-bearing layer group, each
// with a color swatch + checkbox) as a MapLibre control in the top-right control stack,
// styled to match the app's overlay cards. Toggling a checkbox flips every layer in its
// group via setLayoutProperty(visibility); all groups start visible. onDepthToggle bridges
// the Depth checkbox state to React so the depth legend shows only while Depth is on.
export function addLayerToggles(
  map: maplibregl.Map,
  opts: { data: MapData; brand?: string; onDepthToggle?: (visible: boolean) => void } = { data: {} as MapData },
) {
  const groups = presentToggleGroups(opts.data);
  if (groups.length === 0) return; // nothing to toggle
  const brand = opts.brand ?? "#0f172a";

  // Card — matches the app's rounded white/95 overlay cards (not the default ctrl-group box).
  const wrap = document.createElement("div");
  wrap.className = "maplibregl-ctrl";
  wrap.style.background = "rgba(255,255,255,0.95)";
  wrap.style.borderRadius = "12px";
  wrap.style.boxShadow = "0 4px 14px rgba(15,23,42,0.18)";
  wrap.style.padding = "9px 11px";
  wrap.style.font = "12px/1.45 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif";
  wrap.style.color = "#334155";

  const header = document.createElement("div");
  header.textContent = "Map layers";
  header.style.fontSize = "10px";
  header.style.fontWeight = "700";
  header.style.letterSpacing = "0.06em";
  header.style.textTransform = "uppercase";
  header.style.color = "#94a3b8";
  header.style.margin = "0 0 6px";
  wrap.appendChild(header);

  for (const g of groups) {
    const row = document.createElement("label");
    row.style.display = "flex";
    row.style.alignItems = "center";
    row.style.gap = "8px";
    row.style.cursor = "pointer";
    row.style.whiteSpace = "nowrap";
    row.style.padding = "2px 0";

    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = true; // all visible by default
    cb.style.cursor = "pointer";
    cb.style.margin = "0";
    cb.style.accentColor = brand;
    cb.onchange = () => {
      const vis = cb.checked ? "visible" : "none";
      for (const id of g.layers) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", vis);
      if (g.key === "depth") opts.onDepthToggle?.(cb.checked);
    };

    const text = document.createElement("span");
    text.textContent = g.label;
    text.style.flex = "1 1 auto";

    row.appendChild(cb);
    row.appendChild(swatchEl(g, brand));
    row.appendChild(text);
    wrap.appendChild(row);
  }

  map.addControl({ onAdd: () => wrap, onRemove: () => wrap.remove() }, "top-right");
}
