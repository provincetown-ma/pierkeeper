import type { StyleSpecification } from "maplibre-gl";

// OpenStreetMap raster basemap. Fine for dev/low volume; production should swap a
// keyed vector/nautical provider (config-driven tile URL).
export const osmStyle: StyleSpecification = {
  version: 8,
  sources: {
    osm: {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      attribution: "© OpenStreetMap contributors",
    },
  },
  layers: [{ id: "osm", type: "raster", source: "osm" }],
};
