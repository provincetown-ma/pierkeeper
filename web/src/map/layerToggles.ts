import type maplibregl from "maplibre-gl";
import type { MapData } from "./useMapData";

// A toggle group = one user-facing checkbox that controls one or more MapLibre layers.
// `layers` lists every layer id that belongs to the group (depth has one raster layer;
// the survey display layers one each). `present(data)` decides whether the group has any
// data to show — only groups that pass render a row in the control.
export type ToggleGroup = {
  key: "depth" | "eelgrass" | "mooring-blocks";
  label: string;
  layers: string[];
  present: (data: MapData) => boolean;
};

function fcCount(v: unknown): number {
  return ((v as { features?: unknown[] } | undefined)?.features ?? []).length;
}

// The full catalog of toggleable layer groups (declared once). `LAYER_TOGGLE_GROUPS`
// drives both the control's rows and which MapLibre layers each checkbox flips.
export const LAYER_TOGGLE_GROUPS: ToggleGroup[] = [
  { key: "depth", label: "Depth", layers: ["depth-raster"], present: (d) => d.settings.hasDepthSurvey === true },
  { key: "eelgrass", label: "Eelgrass", layers: ["eelgrass-line"], present: (d) => fcCount(d.eelgrass) > 0 },
  { key: "mooring-blocks", label: "Mooring blocks", layers: ["mooring-blocks-pt"], present: (d) => fcCount(d.mooringBlocks) > 0 },
];

// presentToggleGroups returns just the groups that have data for `data` — the rows the
// control should render. Pure (no MapLibre), so it's the unit-testable core.
export function presentToggleGroups(data: MapData): ToggleGroup[] {
  return LAYER_TOGGLE_GROUPS.filter((g) => g.present(data));
}

// addLayerToggles mounts a small checkbox panel (one row per data-bearing layer group)
// as a MapLibre control, mirroring addSatelliteToggle. Toggling a checkbox flips every
// layer in its group via setLayoutProperty(visibility). All groups start visible.
// onDepthToggle is called with the Depth checkbox state so the React legend can show
// only while Depth is on (imperative control ↔ React state bridge).
export function addLayerToggles(
  map: maplibregl.Map,
  opts: { data: MapData; onDepthToggle?: (visible: boolean) => void } = { data: {} as MapData },
) {
  const groups = presentToggleGroups(opts.data);
  if (groups.length === 0) return; // nothing to toggle

  const wrap = document.createElement("div");
  wrap.className = "maplibregl-ctrl maplibregl-ctrl-group";
  wrap.style.padding = "6px 8px";
  wrap.style.background = "#fff";
  wrap.style.font = "12px/1.4 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif";

  for (const g of groups) {
    const row = document.createElement("label");
    row.style.display = "flex";
    row.style.alignItems = "center";
    row.style.gap = "6px";
    row.style.cursor = "pointer";
    row.style.whiteSpace = "nowrap";

    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = true; // all visible by default
    cb.onchange = () => {
      const vis = cb.checked ? "visible" : "none";
      for (const id of g.layers) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", vis);
      if (g.key === "depth") opts.onDepthToggle?.(cb.checked);
    };

    const text = document.createElement("span");
    text.textContent = g.label;
    row.appendChild(cb);
    row.appendChild(text);
    wrap.appendChild(row);
  }

  map.addControl({ onAdd: () => wrap, onRemove: () => wrap.remove() }, "top-right");
}
