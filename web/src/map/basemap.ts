import type { Map, RasterSourceSpecification, StyleSpecification } from "maplibre-gl";

// OpenStreetMap raster basemap. Fine for dev/low volume; production should swap a
// keyed vector/nautical provider (config-driven tile URL).
export const osmStyle: StyleSpecification = {
  version: 8,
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

  const wrap = document.createElement("div");
  wrap.className = "maplibregl-ctrl maplibregl-ctrl-group map-basemap-control";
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
  select.onchange = () => {
    choose(select.value);
    try { localStorage.setItem(BASEMAP_PREF, select.value); } catch { /* The choice still works without storage. */ }
  };
  label.append(caption, select);
  wrap.appendChild(label);
  map.addControl({ onAdd: () => wrap, onRemove: () => wrap.remove() }, "top-right");
}
