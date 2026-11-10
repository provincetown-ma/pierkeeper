import type { Map, RasterSourceSpecification, StyleSpecification } from "maplibre-gl";
import { TOWN_FADE_MS } from "./featureStyles";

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
    osm: {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      // OSM serves tiles to z19; cap the source there so MapLibre overzooms (scales the
      // z19 tile) past it instead of requesting 404 tiles, keeping deep zoom usable.
      maxzoom: 19,
      attribution: "© OpenStreetMap contributors",
    },
  },
  layers: [{ id: "osm", type: "raster", source: "osm" }],
};

const MASSGIS_TILES = "https://tiles.arcgis.com/tiles/hGdibHYSPO59RG1h/arcgis/rest/services";
const MASSGIS_CREDIT = 'Imagery: <a href="https://www.mass.gov/orgs/massgis-bureau-of-geographic-information" target="_blank" rel="noopener">MassGIS (Bureau of Geographic Information), Commonwealth of Massachusetts EOTSS</a>';
const BASEMAP_PREF = "harbor-basemap";
// A folded map: the icon of the base map button on a phone.
const BASEMAP_ICON =
  '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21"/><line x1="9" y1="3" x2="9" y2="18"/><line x1="15" y1="6" x2="15" y2="21"/></svg>';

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
export function addBaseMapSelector(map: Map) {
  if (map.getLayer("satellite")) return;
  for (const { id, source } of imagery) {
    map.addSource(id, source);
    map.addLayer({ id, type: "raster", source: id, layout: { visibility: "none" } });
  }

  const root = document.createElement("div");
  root.className = "maplibregl-ctrl";
  const wrap = document.createElement("div");
  wrap.className = "map-basemap-control";
  const label = document.createElement("label");
  const caption = document.createElement("span");
  caption.textContent = "Base map";
  const select = document.createElement("select");
  select.setAttribute("aria-label", "Base map");
  for (const { id, label: text } of [{ id: "osm", label: "Streets · OpenStreetMap" }, ...imagery]) {
    const option = document.createElement("option");
    option.value = id;
    option.textContent = text;
    select.appendChild(option);
  }

  function choose(id: string) {
    select.value = id;
    for (const layer of imagery) {
      map.setLayoutProperty(layer.id, "visibility", layer.id === id ? "visible" : "none");
    }
  }
  let saved: string | null = null;
  try { saved = localStorage.getItem(BASEMAP_PREF); } catch { /* Storage can be disabled. */ }
  choose(imagery.some(({ id }) => id === saved) ? saved! : "osm");
  // On a phone the card folds into an icon button, like the Map layers panel: open, the card
  // covered the map. A choice folds it again.
  const folds = typeof window !== "undefined" && window.innerWidth < 768;
  const toggleGroup = document.createElement("div");
  toggleGroup.className = "maplibregl-ctrl-group";
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "map-basemap-toggle";
  toggle.title = "Base map";
  toggle.setAttribute("aria-label", "Choose a base map");
  toggle.innerHTML = BASEMAP_ICON;
  toggleGroup.appendChild(toggle);
  const setOpen = (open: boolean) => {
    wrap.style.display = open ? "" : "none";
    toggleGroup.style.display = open ? "none" : "";
    toggle.setAttribute("aria-expanded", String(open));
  };
  toggle.onclick = () => {
    setOpen(true);
    select.focus();
  };
  if (folds) setOpen(false);
  else toggleGroup.style.display = "none";

  select.onchange = () => {
    choose(select.value);
    try { localStorage.setItem(BASEMAP_PREF, select.value); } catch { /* The choice still works without storage. */ }
    if (folds) setOpen(false);
  };
  label.append(caption, select);
  wrap.appendChild(label);
  root.append(toggleGroup, wrap);
  map.addControl({ onAdd: () => root, onRemove: () => root.remove() }, "top-right");
}
