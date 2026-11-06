import type * as maplibregl from "maplibre-gl";
import { apiUrl } from "../lib/appBase";
import { FEATURE_STYLES, MOORING_STATUS_COLORS, mooringStatusColor, MOORING_STATUS_LABELS, mooringMarkerText } from "./featureStyles";
import { applyInventoryFilters, hiddenInventoryRoots } from "./layerToggles";
import { loadLayerPrefs } from "./layerPrefs";
import { circlePolygon } from "../lib/circle";
import type { MapData } from "./useMapData";

// harborLayers draws the harbor on a map: the harbor boundaries, approved waters, restricted
// areas, mooring fields, moorings (with their swing circles and labels), the survey layers, the
// inventory layers, and the depth and sonar rasters. Every harbor map draws through
// renderHarborLayers, so the harbor looks the same on every page. Safe to call again when the
// data changes: sources update in place and each layer is added once.

function asFeature(geom: unknown) {
  return { type: "Feature" as const, geometry: geom, properties: {} };
}
function asFC(v: unknown) {
  return (v as GeoJSON.FeatureCollection) ?? { type: "FeatureCollection", features: [] };
}

// The inventory layers a click (and the pointer cursor) responds to.
export const INVENTORY_CLICK_LAYERS = ["inventory-units-pt", "inventory-groups-pt"];

export function presentLayers(map: maplibregl.Map, ids: string[]): string[] {
  return ids.filter((id) => map.getLayer(id));
}

function esc(v: unknown): string {
  return String(v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));
}

// mooringPopupHTML renders the mooring card for ANY mooring: a header with a colored status
// pill + the mooring label, then — for assigned moorings — the vessel, owner (the permit
// holder's name), and permit number (the HM payload also carries ownerEmail). All values are
// escaped (user input). Exported for unit testing (pure function; the map paint itself is the
// jsdom carve-out).
export function mooringPopupHTML(p: Record<string, unknown>): string {
  const status = p.status != null ? String(p.status) : "";
  const color = mooringStatusColor(status);
  const label = MOORING_STATUS_LABELS[(status in MOORING_STATUS_LABELS ? status : "default") as keyof typeof MOORING_STATUS_LABELS];
  const pill = `<span style="display:inline-block;padding:1px 8px;border-radius:9999px;background:${color};color:#fff;font-weight:600;font-size:11px">${esc(label)}</span>`;
  const header = `<div style="display:flex;align-items:center;gap:6px;margin-bottom:4px">${pill}${p.label ? `<b>${esc(p.label)}</b>` : ""}</div>`;
  const rows: string[] = [];
  if (p.vesselName) rows.push(`<div>🛥 <b>${esc(p.vesselName)}</b>${p.vesselType ? ` · ${esc(p.vesselType)}` : ""}${p.vesselLoaFt ? ` · ${esc(p.vesselLoaFt)} ft` : ""}</div>`);
  if (p.holderName) rows.push(`<div>Owner: ${esc(p.holderName)}</div>`);
  if (p.permitNumber) rows.push(`<div>Permit #: ${esc(p.permitNumber)}</div>`);
  if (p.ownerEmail) rows.push(`<div style="color:#64748b">${esc(p.ownerEmail)}</div>`);
  return `<div style="font:13px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a">${header}${rows.join("")}</div>`;
}

// blockPopupHTML renders a survey mooring-block card from its GeoJSON properties:
// name + classification (uclass) + dimensions (tlength × twidth, when present). All
// values are escaped. Display-only — these never participate in the apply/place flow.
export function blockPopupHTML(p: Record<string, unknown>): string {
  const rows: string[] = [];
  if (p.name) rows.push(`<div><b>${esc(p.name)}</b></div>`);
  if (p.uclass) rows.push(`<div>Classification: ${esc(p.uclass)}</div>`);
  if (p.tlength != null && p.twidth != null) rows.push(`<div>Dimensions: ${esc(p.tlength)} × ${esc(p.twidth)}</div>`);
  else if (p.tlength != null) rows.push(`<div>Length: ${esc(p.tlength)}</div>`);
  else if (p.twidth != null) rows.push(`<div>Width: ${esc(p.twidth)}</div>`);
  const header = rows.length ? "" : `<div><b>Mooring block</b></div>`;
  return `<div style="font:13px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a">${header}${rows.join("")}</div>`;
}

// townPopupHTML renders the card of a town that does not use HarborMaster (the map of the
// region): the town name and state, one line, and a link to the town's website when it has one.
// The link is only an http or https address, and it opens in a new tab. All values are escaped.
export function townPopupHTML(p: Record<string, unknown>): string {
  const name = p.name ? esc(p.name) : "This town";
  const state = p.state ? `, ${esc(p.state)}` : "";
  const site = webAddress(p.website);
  const link = site
    ? `<div style="margin-top:4px"><a href="${esc(site)}" target="_blank" rel="noopener noreferrer" style="color:#0369a1;text-decoration:underline">Visit the town's website</a></div>`
    : "";
  return `<div style="font:13px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a"><div><b>${name}</b>${state}</div><div>This town does not use HarborMaster yet.</div>${link}</div>`;
}

// webAddress returns the value when it is an http or https address, else null.
function webAddress(v: unknown): string | null {
  if (typeof v !== "string" || v === "") return null;
  try {
    const u = new URL(v);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

export function upsertSource(map: maplibregl.Map, id: string, geojson: unknown) {
  const src = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
  if (src) src.setData(geojson as GeoJSON.GeoJSON);
  else map.addSource(id, { type: "geojson", data: geojson as GeoJSON.GeoJSON });
}

// renderHarborLayers draws/updates the read-only harbor layers on a map. `rasters: false` skips
// the depth and sonar rasters: a map without the layer panel (the thumb) must not color the water
// with no legend and no switch.
export function renderHarborLayers(map: maplibregl.Map, data: MapData, brand: string, opts: { rasters?: boolean } = {}) {
  applyData(map, data, brand, opts.rasters ?? true);
}

// addDepthRaster adds the server-rendered color-by-depth raster tile layer when the
// tenant has a survey. Inserted BELOW the lowest vector overlay (via beforeId) so the
// harbor/restricted/mooring markers stay on top; opacity ~0.6 lets the basemap show
// through. Added once (guarded). No survey → no layer.
function addDepthRaster(map: maplibregl.Map, data: MapData) {
  if (!data.settings.hasDepthSurvey) return;
  if (!map.getSource("depth-tiles"))
    map.addSource("depth-tiles", {
      type: "raster",
      tiles: [apiUrl("/map/depth-tiles/{z}/{x}/{y}.png")],
      tileSize: 256,
    });
  if (!map.getLayer("depth-raster")) {
    // Sit beneath the lowest existing vector overlay so markers/lines render on top.
    const below = ["approved-fill", "harbor-line", "restricted-fill", "mooring-field-fill", "eelgrass-line", "mooring-blocks-pt", "moorings-pt"].find((id) => map.getLayer(id));
    map.addLayer({ id: "depth-raster", type: "raster", source: "depth-tiles", paint: { "raster-opacity": 0.6 } }, below);
  }
}

// addSonarRaster adds the server-rendered side-scan sonar imagery tile layer (display-only) when
// the tenant has a sonar survey. Inserted at the VERY BOTTOM — below depth-raster (so depth's
// translucent colors read over the imagery when both are on) and below every vector overlay.
// Added once (guarded). No survey → no layer.
function addSonarRaster(map: maplibregl.Map, data: MapData) {
  if (!data.settings.hasSonarSurvey) return;
  if (!map.getSource("sonar-tiles"))
    map.addSource("sonar-tiles", {
      type: "raster",
      tiles: [apiUrl("/map/sonar-tiles/{z}/{x}/{y}.png")],
      tileSize: 256,
    });
  if (!map.getLayer("sonar-raster")) {
    // Below depth-raster if present, else below the lowest vector overlay.
    const below = ["depth-raster", "approved-fill", "harbor-line", "restricted-fill", "mooring-field-fill", "eelgrass-line", "mooring-blocks-pt", "moorings-pt"].find((id) => map.getLayer(id));
    map.addLayer({ id: "sonar-raster", type: "raster", source: "sonar-tiles", paint: { "raster-opacity": 0.85 } }, below);
  }
}

function applyData(map: maplibregl.Map, data: MapData, brand: string, rasters: boolean) {
  // Approved waters fill (brand, translucent)
  if (data.approvedWaters) {
    upsertSource(map, "approved", asFeature(data.approvedWaters));
    if (!map.getLayer("approved-fill"))
      map.addLayer({ id: "approved-fill", type: "fill", source: "approved", paint: { "fill-color": brand, "fill-opacity": 0.18 } });
  }
  // Harbor boundaries (named polygons; outline only)
  upsertSource(map, "harbors", asFC(data.harbors));
  if (!map.getLayer("harbor-line"))
    map.addLayer({ id: "harbor-line", type: "line", source: "harbors", paint: { "line-color": brand, "line-width": 2 } });
  // Restricted areas (red)
  upsertSource(map, "restricted", asFC(data.restrictedAreas));
  if (!map.getLayer("restricted-fill"))
    map.addLayer({ id: "restricted-fill", type: "fill", source: "restricted", paint: { "fill-color": FEATURE_STYLES.restricted.color, "fill-opacity": FEATURE_STYLES.restricted.fillOpacity } });
  if (!map.getLayer("restricted-line"))
    map.addLayer({ id: "restricted-line", type: "line", source: "restricted", paint: { "line-color": FEATURE_STYLES.restricted.color, "line-width": FEATURE_STYLES.restricted.lineWidth } });
  // Mooring fields (dashed green)
  upsertSource(map, "mooring-field", asFC(data.mooringFields));
  if (!map.getLayer("mooring-field-fill"))
    map.addLayer({ id: "mooring-field-fill", type: "fill", source: "mooring-field", paint: { "fill-color": FEATURE_STYLES["mooring-field"].color, "fill-opacity": FEATURE_STYLES["mooring-field"].fillOpacity } });
  if (!map.getLayer("mooring-field-line"))
    map.addLayer({ id: "mooring-field-line", type: "line", source: "mooring-field", paint: { "line-color": FEATURE_STYLES["mooring-field"].color, "line-width": FEATURE_STYLES["mooring-field"].lineWidth, "line-dasharray": FEATURE_STYLES["mooring-field"].lineDash! } });
  // Moorings — a status-colored dot + a two-line text label (mooring number/name on top,
  // boat name + length below for assigned moorings). markerText is precomputed per feature
  // (pure helper) so the symbol layer just reads it.
  const mooringsSrc = asFC(data.moorings);
  upsertSource(map, "moorings", {
    type: "FeatureCollection",
    features: mooringsSrc.features.map((f) => ({
      ...f,
      properties: { ...(f.properties ?? {}), markerText: mooringMarkerText(f.properties ?? {}) },
    })),
  });
  if (!map.getLayer("moorings-pt"))
    map.addLayer({
      id: "moorings-pt",
      type: "circle",
      source: "moorings",
      paint: {
        "circle-radius": 7,
        "circle-stroke-width": 2,
        "circle-stroke-color": "#ffffff",
        // Color by status (defined once in featureStyles); fallback slate when status is
        // absent (e.g. the fully_hidden ownership policy exposes no status).
        "circle-color": [
          "match",
          ["get", "status"],
          "available", MOORING_STATUS_COLORS.available,
          "applied_for", MOORING_STATUS_COLORS.applied_for,
          "assigned", MOORING_STATUS_COLORS.assigned,
          "inactive", MOORING_STATUS_COLORS.inactive,
          "expired_reserved", MOORING_STATUS_COLORS.expired_reserved,
          "expired", MOORING_STATUS_COLORS.expired,
          "removed", MOORING_STATUS_COLORS.removed,
          "derelict", MOORING_STATUS_COLORS.derelict,
          MOORING_STATUS_COLORS.default,
        ],
      },
    });
  // Two-line label beneath each mooring dot. Collision-managed (overlapping labels drop) +
  // optional, with a white halo for legibility over the basemap. minzoom keeps wide views
  // clean. Added after moorings-pt so labels sit on top.
  if (!map.getLayer("moorings-label"))
    map.addLayer({
      id: "moorings-label",
      type: "symbol",
      source: "moorings",
      minzoom: 13,
      layout: {
        "text-field": ["get", "markerText"],
        "text-font": ["Noto Sans Regular"],
        "text-size": 11,
        "text-line-height": 1.15,
        "text-anchor": "top",
        "text-offset": [0, 0.85],
        "text-allow-overlap": false,
        "text-optional": true,
      },
      paint: {
        "text-color": "#0f172a",
        "text-halo-color": "#ffffff",
        "text-halo-width": 1.4,
      },
    });
  // Swing circles for existing moorings (faint) — so an applying boater sees the field "full".
  // Inserted beneath moorings-pt (which is added just above) so the clickable points stay on top.
  const def = data.settings.defaultReservedRadiusM ?? 15;
  const circleFeatures = asFC(data.moorings)
    .features.map((mf) => {
      const c = (mf.geometry as GeoJSON.Point | undefined)?.coordinates;
      if (!c) return null;
      const r = (mf.properties?.reservedRadiusM as number | undefined) ?? def;
      const circle = circlePolygon(c[0], c[1], r);
      if (!circle) return null;
      // Carry the mooring's status so the "show expired & derelict" filter hides the circle too.
      circle.properties = { ...(circle.properties ?? {}), status: mf.properties?.status };
      return circle;
    })
    .filter((f): f is GeoJSON.Feature<GeoJSON.Polygon> => f !== null);
  upsertSource(map, "mooring-circles", { type: "FeatureCollection", features: circleFeatures });
  if (!map.getLayer("mooring-circles-fill"))
    map.addLayer(
      { id: "mooring-circles-fill", type: "fill", source: "mooring-circles", paint: { "fill-color": brand, "fill-opacity": 0.08 } },
      "moorings-pt",
    );
  if (!map.getLayer("mooring-circles-line"))
    map.addLayer(
      { id: "mooring-circles-line", type: "line", source: "mooring-circles", paint: { "line-color": brand, "line-opacity": 0.25, "line-width": 1 } },
      "moorings-pt",
    );
  // Survey display-only layers (NOT apply/pick targets): eelgrass beds (teal lines) +
  // mooring blocks (slate markers, click-for-attributes popup wired in the map click handler).
  upsertSource(map, "eelgrass", asFC(data.eelgrass));
  if (!map.getLayer("eelgrass-line"))
    map.addLayer({ id: "eelgrass-line", type: "line", source: "eelgrass", paint: { "line-color": FEATURE_STYLES.eelgrass.color, "line-width": FEATURE_STYLES.eelgrass.lineWidth } });
  upsertSource(map, "mooring-blocks", asFC(data.mooringBlocks));
  if (!map.getLayer("mooring-blocks-pt"))
    map.addLayer({
      id: "mooring-blocks-pt",
      type: "circle",
      source: "mooring-blocks",
      paint: { "circle-radius": 4, "circle-color": FEATURE_STYLES["mooring-block"].color, "circle-stroke-width": 1, "circle-stroke-color": "#ffffff" },
    });
  // The inventory: one marker per placed inventory group, labeled with its open count, green
  // when something is open and red when nothing is. Only the harbor map page supplies it
  // (inventory/mapLayer.ts builds the points). The layer panel has one row per tree; a row
  // hides its tree with a filter (layerToggles.ts), because every tree shares these layers.
  if (data.inventoryGroups) {
    upsertSource(map, "inventory-groups", asFC(data.inventoryGroups));
    if (!map.getLayer("inventory-groups-pt"))
      map.addLayer({
        id: "inventory-groups-pt",
        type: "circle",
        source: "inventory-groups",
        paint: {
          "circle-radius": 9,
          "circle-color": ["case", [">", ["get", "open"], 0], "#16a34a", "#dc2626"],
          "circle-stroke-width": 2,
          "circle-stroke-color": "#ffffff",
        },
      });
    if (!map.getLayer("inventory-groups-label"))
      map.addLayer({
        id: "inventory-groups-label",
        type: "symbol",
        source: "inventory-groups",
        layout: {
          "text-field": ["get", "label"],
          "text-font": ["Noto Sans Regular"],
          "text-size": 12,
          "text-anchor": "top",
          "text-offset": [0, 1],
          "text-optional": true,
        },
        paint: { "text-color": "#14532d", "text-halo-color": "#ffffff", "text-halo-width": 1.5 },
      });
  }
  // The unit dots: units with their own point, green when open and red when taken, from zoom
  // 16 (the code shows from zoom 17). A group whose units all have points hides its marker from
  // zoom 16, where its dots take over; any other group keeps its marker at every zoom.
  if (data.inventoryUnits) {
    upsertSource(map, "inventory-units", asFC(data.inventoryUnits));
    if (!map.getLayer("inventory-units-pt"))
      map.addLayer({
        id: "inventory-units-pt",
        type: "circle",
        source: "inventory-units",
        minzoom: 16,
        paint: {
          "circle-radius": 6,
          "circle-color": ["match", ["get", "status"], "open", "#16a34a", "#dc2626"],
          "circle-stroke-width": 1.5,
          "circle-stroke-color": "#ffffff",
        },
      });
    if (!map.getLayer("inventory-units-label"))
      map.addLayer({
        id: "inventory-units-label",
        type: "symbol",
        source: "inventory-units",
        minzoom: 17,
        layout: {
          "text-field": ["get", "code"],
          "text-font": ["Noto Sans Regular"],
          "text-size": 11,
          "text-anchor": "top",
          "text-offset": [0, 0.8],
          "text-optional": true,
        },
        paint: { "text-color": "#334155", "text-halo-color": "#ffffff", "text-halo-width": 1.5 },
      });
  }
  // The filters: the trees the person turned off, and the group markers' zoom rule.
  if (data.inventoryGroups || data.inventoryUnits) applyInventoryFilters(map, hiddenInventoryRoots(data.inventoryTrees, loadLayerPrefs()));
  // Raster backdrops (below the vector overlays). Added last so their beforeId targets (the
  // lowest overlay) already exist; guarded so each is added once. Depth first, then sonar
  // (which sits below depth-raster) so depth's translucent colors read over the sonar imagery.
  if (!rasters) return;
  addDepthRaster(map, data);
  addSonarRaster(map, data);
}
