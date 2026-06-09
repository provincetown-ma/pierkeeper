import { useEffect, useRef } from "react";
import maplibregl from "maplibre-gl";
import { osmStyle, addSatelliteToggle } from "./basemap";
import { FEATURE_STYLES } from "./featureStyles";
import { circlePolygon } from "../lib/circle";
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
  | { kind: "point"; lng: number; lat: number };

// MapView renders the harbor (read-only) on a MapLibre map. Layers are driven by the
// /map payload; sources are updated in place when data changes. When onPick is set
// the map is "apply mode": clicking a placed mooring claims it (claim_existing); any
// other water click is a candidate point (the server decides validity = inside a
// mooring field).
// A live "candidate" mooring placement: a draggable dot + a swing circle sized by the
// vessel's LOA (radiusM, server-computed). validity recolors it green/red.
export type MapCandidate = { lng: number; lat: number; radiusM?: number; valid?: boolean } | null;

export function MapView({
  data,
  brand,
  onPick,
  candidate,
  onCandidateMove,
}: {
  data: MapData;
  brand: string;
  onPick?: (p: MapPick) => void;
  candidate?: MapCandidate;
  onCandidateMove?: (lng: number, lat: number) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const readyRef = useRef(false);
  const onPickRef = useRef(onPick);
  onPickRef.current = onPick;
  // Refs so the create-once map effect never depends on the candidate/callback.
  const onCandidateMoveRef = useRef(onCandidateMove);
  onCandidateMoveRef.current = onCandidateMove;
  const candidateMarkerRef = useRef<maplibregl.Marker | null>(null);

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
      const hits = map.queryRenderedFeatures(ev.point, { layers: presentLayers(map, ["moorings-pt"]) });
      const mooring = hits.find((h) => h.layer.id === "moorings-pt");
      const pick = onPickRef.current;
      if (!pick) {
        // Info mode: clicking a mooring shows its vessel/permit details.
        if (mooring) {
          new maplibregl.Popup({ closeButton: true, maxWidth: "260px" })
            .setLngLat(ev.lngLat)
            .setHTML(mooringPopupHTML(mooring.properties ?? {}))
            .addTo(map);
        }
        return;
      }
      if (mooring) {
        const p = mooring.properties ?? {};
        pick({ kind: "mooring", mooringId: String(p.id), status: String(p.status ?? "") });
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

  // Maintain the draggable candidate dot + its swing circle. Keyed on `candidate` (not
  // the callbacks, which live in refs) so dragging never recreates the map.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const color = candidateColor(candidate?.valid, brand);

    if (candidate) {
      // One reused draggable marker; create on first appearance, else reposition.
      let m = candidateMarkerRef.current;
      if (!m) {
        m = new maplibregl.Marker({ draggable: true, color }).setLngLat([candidate.lng, candidate.lat]).addTo(map);
        m.on("dragend", () => {
          const ll = m!.getLngLat();
          onCandidateMoveRef.current?.(ll.lng, ll.lat);
        });
        candidateMarkerRef.current = m;
      } else {
        m.setLngLat([candidate.lng, candidate.lat]);
        m.getElement().querySelectorAll("svg path[fill]").forEach((p) => p.setAttribute("fill", color));
      }
    } else if (candidateMarkerRef.current) {
      candidateMarkerRef.current.remove();
      candidateMarkerRef.current = null;
    }

    // The swing circle (only when a radius is known).
    const circle = candidate && candidate.radiusM ? circlePolygon(candidate.lng, candidate.lat, candidate.radiusM) : null;
    const fc: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: circle ? [circle] : [] };
    upsertSource(map, "candidate-circle", fc);
    if (!map.getLayer("candidate-circle-fill"))
      map.addLayer({ id: "candidate-circle-fill", type: "fill", source: "candidate-circle", paint: { "fill-color": color, "fill-opacity": 0.15 } });
    else map.setPaintProperty("candidate-circle-fill", "fill-color", color);
    if (!map.getLayer("candidate-circle-line"))
      map.addLayer({ id: "candidate-circle-line", type: "line", source: "candidate-circle", paint: { "line-color": color, "line-width": 2 } });
    else map.setPaintProperty("candidate-circle-line", "line-color", color);
  }, [candidate, brand]);

  // Tidy the candidate marker on unmount (the map's own cleanup drops its sources/layers).
  useEffect(() => {
    return () => {
      candidateMarkerRef.current?.remove();
      candidateMarkerRef.current = null;
    };
  }, []);

  return <div ref={containerRef} style={{ position: "absolute", inset: 0 }} />;
}

// Candidate marker/circle color: green when valid, red when invalid, brand while unknown.
function candidateColor(valid: boolean | undefined, brand: string): string {
  if (valid === true) return "#16a34a";
  if (valid === false) return "#dc2626";
  return brand;
}

function presentLayers(map: maplibregl.Map, ids: string[]): string[] {
  return ids.filter((id) => map.getLayer(id));
}

function esc(v: unknown): string {
  return String(v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));
}

// mooringPopupHTML renders the public mooring card (vessel + permit holder + permit number);
// the harbor master's payload also carries ownerEmail. All values are escaped (user input).
function mooringPopupHTML(p: Record<string, unknown>): string {
  const occupied = p.status === "assigned" || p.occupied === true;
  const rows: string[] = [];
  if (p.vesselName) rows.push(`<div>🛥 <b>${esc(p.vesselName)}</b>${p.vesselType ? ` · ${esc(p.vesselType)}` : ""}${p.vesselLoaFt ? ` · ${esc(p.vesselLoaFt)} ft` : ""}</div>`);
  if (p.holderName) rows.push(`<div>Permit holder: ${esc(p.holderName)}</div>`);
  if (p.permitNumber) rows.push(`<div>Permit #: ${esc(p.permitNumber)}</div>`);
  if (p.ownerEmail) rows.push(`<div style="color:#64748b">${esc(p.ownerEmail)}</div>`);
  const header = rows.length ? "" : `<div><b>${occupied ? "Occupied" : "Available"} mooring</b></div>`;
  return `<div style="font:13px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a">${header}${rows.join("")}</div>`;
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
    map.addLayer({ id: "restricted-fill", type: "fill", source: "restricted", paint: { "fill-color": FEATURE_STYLES.restricted.color, "fill-opacity": FEATURE_STYLES.restricted.fillOpacity } });
  if (!map.getLayer("restricted-line"))
    map.addLayer({ id: "restricted-line", type: "line", source: "restricted", paint: { "line-color": FEATURE_STYLES.restricted.color, "line-width": FEATURE_STYLES.restricted.lineWidth } });
  // Mooring fields (dashed green)
  upsertSource(map, "mooring-field", asFC(data.mooringFields));
  if (!map.getLayer("mooring-field-fill"))
    map.addLayer({ id: "mooring-field-fill", type: "fill", source: "mooring-field", paint: { "fill-color": FEATURE_STYLES["mooring-field"].color, "fill-opacity": FEATURE_STYLES["mooring-field"].fillOpacity } });
  if (!map.getLayer("mooring-field-line"))
    map.addLayer({ id: "mooring-field-line", type: "line", source: "mooring-field", paint: { "line-color": FEATURE_STYLES["mooring-field"].color, "line-width": FEATURE_STYLES["mooring-field"].lineWidth, "line-dasharray": FEATURE_STYLES["mooring-field"].lineDash! } });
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
  // Swing circles for existing moorings (faint) — so an applying boater sees the field "full".
  // Inserted beneath moorings-pt (which is added just above) so the clickable points stay on top.
  const def = data.settings.defaultReservedRadiusM ?? 15;
  const circleFeatures = asFC(data.moorings)
    .features.map((mf) => {
      const c = (mf.geometry as GeoJSON.Point | undefined)?.coordinates;
      if (!c) return null;
      const r = (mf.properties?.reservedRadiusM as number | undefined) ?? def;
      return circlePolygon(c[0], c[1], r);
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
}
