import maplibregl, { type StyleSpecification } from "maplibre-gl";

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

// addSatelliteToggle adds an Esri World Imagery satellite layer (hidden by default,
// sitting just above the OSM base) plus a Map/Satellite toggle control. Call it in a
// map's "load" handler BEFORE adding data layers, so data renders on top of either base.
// (Esri World Imagery is free for dev; production should use a keyed imagery provider.)
export function addSatelliteToggle(map: maplibregl.Map) {
  if (map.getLayer("satellite")) return;
  map.addSource("satellite", {
    type: "raster",
    tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"],
    tileSize: 256,
    // Esri World Imagery declares LODs to z23 globally, but actual coverage bottoms out
    // around z19 in most places (incl. Provincetown harbor) — deeper requests return Esri's
    // "Map data not yet available" placeholder tile. Cap the source at z19 so MapLibre
    // overzooms (scales the z19 tile) past it instead, eliminating the placeholder while
    // keeping deep zoom usable. (Prod should swap a keyed provider with higher-res coverage.)
    maxzoom: 19,
    attribution: "Imagery © Esri",
  });
  map.addLayer({ id: "satellite", type: "raster", source: "satellite", layout: { visibility: "none" } });

  const wrap = document.createElement("div");
  wrap.className = "maplibregl-ctrl maplibregl-ctrl-group";
  const btn = document.createElement("button");
  btn.type = "button";
  btn.title = "Toggle satellite view";
  btn.textContent = "🛰";
  let on = false;
  btn.onclick = () => {
    on = !on;
    map.setLayoutProperty("satellite", "visibility", on ? "visible" : "none");
    btn.style.background = on ? "#0284c7" : "";
  };
  wrap.appendChild(btn);
  map.addControl({ onAdd: () => wrap, onRemove: () => wrap.remove() }, "top-right");
}
