import { useEffect, useRef } from "react";
import maplibregl from "maplibre-gl";
import { osmStyle, addSatelliteToggle } from "./basemap";
import type { MapData } from "./useMapData";

function asFeature(geom: unknown) {
  return { type: "Feature" as const, geometry: geom, properties: {} };
}
function asFC(v: unknown) {
  return (v as GeoJSON.FeatureCollection) ?? { type: "FeatureCollection", features: [] };
}

// MapPick is what the apply flow gets when the user clicks the map.
export type MapPick =
  | { kind: "mooring"; mooringId: string; status: string }
  | { kind: "claim_box"; claimBoxId: string; lng: number; lat: number }
  | { kind: "point"; lng: number; lat: number };

// MapView renders the harbor (read-only) on a MapLibre map. Layers are driven by the
// /map payload; sources are updated in place when data changes. When onPick is set
// the map is "apply mode": clicks resolve to a mooring, a claim box, or open water.
export function MapView({ data, brand, onPick }: { data: MapData; brand: string; onPick?: (p: MapPick) => void }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const readyRef = useRef(false);
  const onPickRef = useRef(onPick);
  onPickRef.current = onPick;

  // Create the map once.
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const lng = data.settings.centerLng ?? -70.5;
    const lat = data.settings.centerLat ?? 42.3;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: osmStyle,
      center: [lng, lat],
      zoom: data.settings.defaultZoom ?? 12,
    });
    map.addControl(new maplibregl.NavigationControl({}), "top-right");
    map.on("load", () => {
      readyRef.current = true;
      addSatelliteToggle(map);
      applyData(map, data, brand);
    });
    map.on("click", (ev) => {
      const pick = onPickRef.current;
      if (!pick) return;
      const hits = map.queryRenderedFeatures(ev.point, { layers: presentLayers(map, ["moorings-pt", "claim-fill"]) });
      const mooring = hits.find((h) => h.layer.id === "moorings-pt");
      if (mooring) {
        const p = mooring.properties ?? {};
        pick({ kind: "mooring", mooringId: String(p.id), status: String(p.status ?? "") });
        return;
      }
      const box = hits.find((h) => h.layer.id === "claim-fill");
      if (box) {
        pick({ kind: "claim_box", claimBoxId: String(box.properties?.id), lng: ev.lngLat.lng, lat: ev.lngLat.lat });
        return;
      }
      pick({ kind: "point", lng: ev.lngLat.lng, lat: ev.lngLat.lat });
    });
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      readyRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-apply on data/brand change.
  useEffect(() => {
    const map = mapRef.current;
    if (map && readyRef.current) applyData(map, data, brand);
  }, [data, brand]);

  return <div ref={containerRef} style={{ position: "absolute", inset: 0 }} />;
}

function presentLayers(map: maplibregl.Map, ids: string[]): string[] {
  return ids.filter((id) => map.getLayer(id));
}

function upsertSource(map: maplibregl.Map, id: string, geojson: unknown) {
  const src = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
  if (src) src.setData(geojson as GeoJSON.GeoJSON);
  else map.addSource(id, { type: "geojson", data: geojson as GeoJSON.GeoJSON });
}

// renderHarborLayers draws/updates the read-only harbor layers on a map. Exported so
// the admin editor can render existing geometry on its own (Terra-Draw-equipped) map.
export function renderHarborLayers(map: maplibregl.Map, data: MapData, brand: string) {
  applyData(map, data, brand);
}

function applyData(map: maplibregl.Map, data: MapData, brand: string) {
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
    map.addLayer({ id: "restricted-fill", type: "fill", source: "restricted", paint: { "fill-color": "#dc2626", "fill-opacity": 0.3 } });
  if (!map.getLayer("restricted-line"))
    map.addLayer({ id: "restricted-line", type: "line", source: "restricted", paint: { "line-color": "#dc2626", "line-width": 1 } });
  // Claim boxes (dashed green)
  upsertSource(map, "claim", asFC(data.claimBoxes));
  if (!map.getLayer("claim-fill"))
    map.addLayer({ id: "claim-fill", type: "fill", source: "claim", paint: { "fill-color": "#16a34a", "fill-opacity": 0.08 } });
  if (!map.getLayer("claim-line"))
    map.addLayer({ id: "claim-line", type: "line", source: "claim", paint: { "line-color": "#16a34a", "line-width": 2, "line-dasharray": [2, 2] } });
  // Moorings (occupied = brand, available = white)
  upsertSource(map, "moorings", asFC(data.moorings));
  if (!map.getLayer("moorings-pt"))
    map.addLayer({
      id: "moorings-pt",
      type: "circle",
      source: "moorings",
      paint: {
        "circle-radius": 6,
        "circle-stroke-width": 2,
        "circle-stroke-color": brand,
        "circle-color": ["case", ["==", ["get", "occupied"], true], brand, ["==", ["get", "status"], "assigned"], brand, "#ffffff"],
      },
    });
}
