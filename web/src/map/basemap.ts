import * as maplibregl from "maplibre-gl";
import type { Map, RasterSourceSpecification, StyleSpecification } from "maplibre-gl";
import { Protocol } from "pmtiles";
import { TOWN_FADE_MS } from "./featureStyles";
import { TIDELINE_COLORS } from "../tideline/tokens";
import { buildGraticule } from "./graticule";

const OSM_RASTER_SOURCE: RasterSourceSpecification = {
  type: "raster",
  tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
  tileSize: 256,
  // OSM serves tiles to z19; cap the source there so MapLibre overzooms (scales the
  // z19 tile) past it instead of requesting 404 tiles, keeping deep zoom usable.
  maxzoom: 19,
  attribution: "© OpenStreetMap contributors",
};

// OpenStreetMap raster basemap. Fine for dev/low volume; production should swap a
// keyed vector/nautical provider (config-driven tile URL).
export const osmStyle: StyleSpecification = {
  version: 8,
  // A change of a paint property (the opacity of a town) animates over this time.
  transition: { duration: TOWN_FADE_MS, delay: 0 },
  // Font glyphs for text labels (mooring markers), SELF-HOSTED from web/public/fonts (Noto
  // Sans Regular, OFL — see fonts/ATTRIBUTION.md). Same-origin so it works in dev (Vite serves
  // public/) and prod (the Go webui handler serves the embedded files); no external CDN
  // dependency. Missing ranges 404 (handler-enforced) so the map degrades gracefully.
  glyphs: "/fonts/{fontstack}/{range}.pbf",
  sources: {
    osm: OSM_RASTER_SOURCE,
  },
  layers: [{ id: "osm", type: "raster", source: "osm" }],
};

let pmtilesRegistered = false;

/**
 * Register the PMTiles protocol handler with MapLibre once per module load.
 */
export function ensurePmtilesProtocol(): void {
  if (pmtilesRegistered) return;
  if (typeof maplibregl.addProtocol !== "function") return;
  const protocol = new Protocol();
  maplibregl.addProtocol("pmtiles", protocol.tile as unknown as maplibregl.AddProtocolAction);
  pmtilesRegistered = true;
}

/**
 * Tideline nautical chart base style backed by Protomaps, NOAA shoal PMTiles, and a graticule.
 */
export const chartStyle: StyleSpecification = {
  version: 8,
  transition: { duration: TOWN_FADE_MS, delay: 0 },
  glyphs: "/fonts/{fontstack}/{range}.pbf",
  sources: {
    protomaps: {
      type: "vector",
      url: "pmtiles:///tiles/protomaps-new-england.pmtiles",
      attribution: "© OpenStreetMap contributors",
    },
    shoals: {
      type: "vector",
      url: "pmtiles:///tiles/shoals-new-england.pmtiles",
      attribution: "NOAA ENC (not for navigation)",
    },
    graticule: {
      type: "geojson",
      data: buildGraticule(),
    },
  },
  layers: [
    {
      id: "chart-background",
      type: "background",
      paint: { "background-color": TIDELINE_COLORS.deep },
    },
    {
      id: "chart-shoals",
      type: "fill",
      source: "shoals",
      "source-layer": "shoals",
      paint: { "fill-color": TIDELINE_COLORS.shoal },
    },
    {
      id: "chart-land",
      type: "fill",
      source: "protomaps",
      "source-layer": "earth",
      paint: { "fill-color": TIDELINE_COLORS.land },
    },
    {
      id: "chart-shoreline",
      type: "line",
      source: "protomaps",
      "source-layer": "earth",
      paint: { "line-color": "#86A0A7", "line-width": 1 },
    },
    {
      id: "chart-water-inland",
      type: "fill",
      source: "protomaps",
      "source-layer": "water",
      // The Protomaps water layer includes the ocean. Tint only lakes and rivers, so deep
      // water keeps the near-white background.
      filter: ["!=", ["get", "kind"], "ocean"],
      paint: { "fill-color": TIDELINE_COLORS.shoal },
    },
    {
      id: "chart-graticule-lines",
      type: "line",
      source: "graticule",
      filter: ["==", ["get", "kind"], "line"],
      paint: { "line-color": TIDELINE_COLORS.line, "line-width": 1, "line-opacity": 0.7 },
    },
    {
      id: "chart-graticule-labels",
      type: "symbol",
      source: "graticule",
      filter: ["==", ["get", "kind"], "label"],
      layout: {
        "text-field": ["get", "label"],
        "text-font": ["Noto Sans Regular"],
        "text-size": 10,
      },
      paint: {
        "text-color": TIDELINE_COLORS.muted,
        "text-halo-color": TIDELINE_COLORS.deep,
        "text-halo-width": 1,
      },
    },
    {
      id: "chart-water-labels",
      type: "symbol",
      source: "protomaps",
      "source-layer": "water",
      layout: {
        "text-field": ["get", "name"],
        "text-font": ["Noto Sans Regular"],
        "text-size": 12,
        "text-letter-spacing": 0.12,
      },
      paint: {
        "text-color": "#55717A",
        "text-halo-color": TIDELINE_COLORS.deep,
        "text-halo-width": 1,
      },
    },
    {
      id: "chart-place-labels",
      type: "symbol",
      source: "protomaps",
      "source-layer": "places",
      layout: {
        "text-field": ["get", "name"],
        "text-font": ["Noto Sans Regular"],
        "text-size": 12,
      },
      paint: {
        "text-color": TIDELINE_COLORS.slate,
        "text-halo-color": TIDELINE_COLORS.land,
        "text-halo-width": 1,
      },
    },
  ],
};

const MASSGIS_TILES = "https://tiles.arcgis.com/tiles/hGdibHYSPO59RG1h/arcgis/rest/services";
const MASSGIS_CREDIT = 'Imagery: <a href="https://www.mass.gov/orgs/massgis-bureau-of-geographic-information" target="_blank" rel="noopener">MassGIS (Bureau of Geographic Information), Commonwealth of Massachusetts EOTSS</a>';
const BASEMAP_PREF = "harbor-basemap";
const CHART_BASEMAP_PREF = "harbor-basemap-chart";
// A folded map: the icon of the base map button.
const BASEMAP_ICON =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21"/><line x1="9" y1="3" x2="9" y2="18"/><line x1="15" y1="6" x2="15" y2="21"/></svg>';
// The mark of the chosen base map in the menu.
const CHECK_ICON =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="5 12 10 17 19 7"/></svg>';

// Keep OSM underneath the imagery for locations outside its coverage and for wide views.
// Source zoom limits let MapLibre enlarge existing tiles when the user zooms in further.
const imagery: { id: string; label: string; source: RasterSourceSpecification }[] = [
  {
    id: "satellite", label: "Satellite · Esri",
    source: {
      type: "raster", tileSize: 256, maxzoom: 19,
      tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"],
      attribution: "Imagery © Esri",
    },
  },
  ...[
    { id: "massgis-2025", year: 2025, service: "Massachusetts_Aerial_Imagery_2025" },
    { id: "massgis-2023", year: 2023, service: "orthos2023" },
  ].map(({ id, year, service }) => ({
    id, label: `MassGIS ${year}`,
    source: {
      type: "raster" as const, tileSize: 256, minzoom: 7, maxzoom: 20,
      bounds: [-73.53, 41.22, -69.91, 42.91] as [number, number, number, number],
      tiles: [`${MASSGIS_TILES}/${service}/MapServer/tile/{z}/{y}/{x}`],
      attribution: `${MASSGIS_CREDIT} · ${year}`,
    },
  })),
  {
    id: "us-naip", label: "US NAIP",
    source: {
      type: "raster", tileSize: 256, maxzoom: 18,
      bounds: [-125, 24, -66, 50],
      // NAIP is an image service, not a cached XYZ service. MapLibre substitutes each tile's bounding box.
      tiles: ["https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPImagery/ImageServer/exportImage?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=256,256&format=png&f=image"],
      attribution: 'Imagery: <a href="https://www.usgs.gov/programs/national-geospatial-program/national-map" target="_blank" rel="noopener">USGS, USDA, The National Map</a> · NAIP (dates vary)',
    },
  },
];

// Add before harbor and editor layers. Changing the base only changes visibility, preserving overlays and the view.
export function addBaseMapSelector(map: Map, opts?: { defaultBase?: "chart" | "osm" }) {
  if (map.getLayer("satellite")) return;
  const isChart = opts?.defaultBase === "chart";
  const prefKey = isChart ? CHART_BASEMAP_PREF : BASEMAP_PREF;
  const baseOption = isChart
    ? { id: "chart", label: "Nautical chart" }
    : { id: "osm", label: "Streets · OpenStreetMap" };
  const toggleLayers = isChart
    ? [{ id: "osm", label: "Streets · OpenStreetMap", source: OSM_RASTER_SOURCE }, ...imagery]
    : imagery;

  for (const { id, source } of toggleLayers) {
    map.addSource(id, source);
    map.addLayer({ id, type: "raster", source: id, layout: { visibility: "none" } });
  }

  // The control is one icon button, the size of a zoom button. A click opens a small menu to the
  // left of it, so the controls under it do not move. A choice, Escape or a click outside closes it.
  const root = document.createElement("div");
  root.className = "maplibregl-ctrl map-basemap";
  const group = document.createElement("div");
  group.className = "maplibregl-ctrl-group";
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "map-basemap-toggle";
  toggle.title = "Base map";
  toggle.setAttribute("aria-label", "Choose a base map");
  toggle.setAttribute("aria-haspopup", "menu");
  toggle.innerHTML = BASEMAP_ICON;
  group.appendChild(toggle);

  const menu = document.createElement("div");
  menu.className = "map-basemap-menu";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", "Base map");
  const items = [baseOption, ...toggleLayers].map(({ id, label }) => {
    const item = document.createElement("button");
    item.type = "button";
    item.setAttribute("role", "menuitemradio");
    item.dataset.basemap = id;
    const text = document.createElement("span");
    text.textContent = label;
    const check = document.createElement("span");
    check.className = "map-basemap-check";
    check.innerHTML = CHECK_ICON;
    item.append(text, check);
    menu.appendChild(item);
    return item;
  });

  let activeId = "";
  let probeId = 0;
  function probeChartTiles() {
    if (!isChart || activeId !== "chart" || typeof fetch !== "function") return;
    const seq = ++probeId;
    void fetch("/tiles/protomaps-new-england.pmtiles", { method: "HEAD" })
      .then((res) => {
        if (seq !== probeId || activeId !== "chart" || res.ok) return;
        if (map.getLayer("satellite")) map.setLayoutProperty("satellite", "visibility", "visible");
      })
      .catch(() => {
        if (seq !== probeId || activeId !== "chart") return;
        if (map.getLayer("satellite")) map.setLayoutProperty("satellite", "visibility", "visible");
      });
  }

  function choose(id: string) {
    activeId = id;
    for (const item of items) item.setAttribute("aria-checked", String(item.dataset.basemap === id));
    for (const layer of toggleLayers) {
      map.setLayoutProperty(layer.id, "visibility", layer.id === id ? "visible" : "none");
    }
    if (isChart && id === "chart") probeChartTiles();
  }
  let saved: string | null = null;
  try { saved = localStorage.getItem(prefKey); } catch { /* Storage can be disabled. */ }
  choose(toggleLayers.some(({ id }) => id === saved) ? saved! : baseOption.id);

  let isOpen = false;
  const setOpen = (open: boolean) => {
    isOpen = open;
    menu.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
  };
  setOpen(false);
  toggle.onclick = () => {
    setOpen(!isOpen);
    if (isOpen) (items.find((i) => i.getAttribute("aria-checked") === "true") ?? items[0]).focus();
  };
  for (const item of items) {
    item.onclick = () => {
      const id = item.dataset.basemap!;
      choose(id);
      try { localStorage.setItem(prefKey, id); } catch { /* The choice still works without storage. */ }
      setOpen(false);
      toggle.focus();
    };
  }
  // The keyboard: the arrows move in the menu, Escape closes it.
  menu.onkeydown = (ev) => {
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    if (ev.key === "Escape") {
      setOpen(false);
      toggle.focus();
    } else if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      ev.preventDefault();
      items[(at + (ev.key === "ArrowDown" ? 1 : items.length - 1)) % items.length].focus();
    }
  };
  const onOutside = (ev: Event) => {
    if (isOpen && !root.contains(ev.target as Node)) setOpen(false);
  };
  root.append(group, menu);
  map.addControl(
    {
      onAdd: () => {
        document.addEventListener("pointerdown", onOutside);
        return root;
      },
      onRemove: () => {
        document.removeEventListener("pointerdown", onOutside);
        root.remove();
      },
    },
    "top-right",
  );
}
