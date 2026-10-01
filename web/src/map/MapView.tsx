import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import { osmStyle, addSatelliteToggle } from "./basemap";
import { FEATURE_STYLES, depthRampGradient, INTERTIDAL_CROSSHATCH, DEPTH_BAND_M, MOORING_STATUS_COLORS, mooringStatusColor, MOORING_STATUS_LABELS, mooringMarkerText } from "./featureStyles";
import { addLayerToggles, type LayerToggles } from "./layerToggles";
import { loadLayerPrefs, layerVisible } from "./layerPrefs";
import { circlePolygon } from "../lib/circle";
import { depthUnitOf, metersToUnit, formatDepth, type DepthUnit } from "../lib/depthUnits";
import { trailingThrottle } from "../lib/throttle";
import type { MapData } from "./useMapData";
import { parseTypeIds } from "../inventory/mapLayer";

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
  depthProbe,
  onInventoryGroupClick,
  onInventoryUnitClick,
  admin = false,
}: {
  data: MapData;
  brand: string;
  // admin: the viewer manages this harbor. Some layer groups start off for an admin.
  admin?: boolean;
  onPick?: (p: MapPick) => void;
  candidate?: MapCandidate;
  onCandidateMove?: (lng: number, lat: number) => void;
  depthProbe?: (lng: number, lat: number) => Promise<number | null>;
  // The "Available" layer: a click on a group marker or a unit dot, with the permit types that
  // sell it. The caller opens its apply form there.
  onInventoryGroupClick?: (nodeId: string, permitTypeIds: string[]) => void;
  onInventoryUnitClick?: (unitId: string, permitTypeIds: string[], status: "open" | "taken") => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const readyRef = useRef(false);
  // A render-visible mirror of readyRef, flipped true on the map's `load`. Effects that must run
  // once the map exists (the cursor) depend on it so they fire even when the page mounts
  // already in apply mode — a plain readyRef guard would early-return and never re-run.
  const [ready, setReady] = useState(false);
  // Whether the Depth layer is toggled on — drives the depth legend. The imperative
  // toggle control updates this via its onDepthToggle callback. Seeded true (the control
  // defaults all layers visible) only when a survey exists.
  const [depthOn, setDepthOn] = useState(false);
  const hasDepth = data.settings.hasDepthSurvey === true;
  // Live depth-on-hover: the meters value under the pointer (null = off-coverage), and "have we
  // probed yet" so the readout shows a placeholder before the first move. Latest-wins guards
  // against an out-of-order probe response overwriting a newer one.
  const [hoverDepthM, setHoverDepthM] = useState<number | null>(null);
  const [hoverProbed, setHoverProbed] = useState(false);
  const probeSeqRef = useRef(0);
  const depthProbeRef = useRef(depthProbe);
  depthProbeRef.current = depthProbe;
  // The throttled hover-depth probe, held so the candidate drag handler can drive the readout
  // too — a MapLibre marker drag doesn't re-emit map `mousemove`, so without this the top-center
  // readout would freeze while dragging the pin (the primary placement interaction).
  const probeDepthRef = useRef<((lng: number, lat: number) => void) | null>(null);
  const onPickRef = useRef(onPick);
  onPickRef.current = onPick;
  const onInventoryGroupClickRef = useRef(onInventoryGroupClick);
  onInventoryGroupClickRef.current = onInventoryGroupClick;
  const onInventoryUnitClickRef = useRef(onInventoryUnitClick);
  onInventoryUnitClickRef.current = onInventoryUnitClick;
  // Refs so the create-once map effect never depends on the candidate/callback.
  const onCandidateMoveRef = useRef(onCandidateMove);
  onCandidateMoveRef.current = onCandidateMove;
  const candidateMarkerRef = useRef<maplibregl.Marker | null>(null);
  // The candidate marker's drag re-validate throttle — held so we can cancel a pending trailing
  // fire when the marker is removed / the map unmounts (else it'd call onCandidateMove after).
  const dragThrottleRef = useRef<{ cancel: () => void } | null>(null);
  // True while the user is actively dragging the candidate pin — suppresses the effect's
  // setLngLat (the pointer owns the marker position) and lets the drag handler drive the circle.
  const draggingRef = useRef(false);
  // Latest radius for live circle redraws during a drag (the throttled validate updates it).
  const candidateRadiusRef = useRef<number | undefined>(undefined);
  candidateRadiusRef.current = candidate?.radiusM;
  // Latest data for the create-once load handler (which can't depend on `data`).
  const dataRef = useRef(data);
  dataRef.current = data;
  const adminRef = useRef(admin);
  adminRef.current = admin;
  // The layer panel, so a layer whose data arrives late (Available) can add its row.
  const togglesRef = useRef<LayerToggles | null>(null);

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
      setReady(true);
      addSatelliteToggle(map);
      applyData(map, dataRef.current, brand, adminRef.current);
      // "Map layers" panel — a row (checkbox + color swatch) per data-bearing layer group
      // (harbor, restricted, mooring fields, moorings, depth, eelgrass, mooring blocks).
      // The control restores each layer's saved on/off choice and seeds the depth legend
      // via onDepthToggle (respecting a persisted "depth off"), so no separate seed here.
      togglesRef.current = addLayerToggles(map, { data: dataRef.current, brand, admin: adminRef.current, onDepthToggle: setDepthOn });
    });
    map.on("click", (ev) => {
      // The "Available" layer comes first: a unit dot, else a group marker, opens the apply
      // form there. While a mooring is being placed (onPick set), the placement wins and the
      // inventory layers are ignored.
      const invLayers = onPickRef.current ? [] : presentLayers(map, INVENTORY_CLICK_LAYERS);
      const inv = invLayers.length > 0 ? map.queryRenderedFeatures(ev.point, { layers: invLayers }) : [];
      const unitHit = inv.find((h) => h.layer.id === "inventory-units-pt");
      const groupHit = inv.find((h) => h.layer.id === "inventory-groups-pt");
      if (unitHit && onInventoryUnitClickRef.current) {
        const p = unitHit.properties ?? {};
        onInventoryUnitClickRef.current(String(p.id), parseTypeIds(p.typeIds), p.status === "open" ? "open" : "taken");
        return;
      }
      if (groupHit && onInventoryGroupClickRef.current) {
        const p = groupHit.properties ?? {};
        onInventoryGroupClickRef.current(String(p.id), parseTypeIds(p.typeIds));
        return;
      }
      // moorings-pt is the only apply/pick target; mooring-blocks are display-only and
      // only ever produce an info popup (never feed the apply/place path).
      const hits = map.queryRenderedFeatures(ev.point, { layers: presentLayers(map, ["moorings-pt", "mooring-blocks-pt"]) });
      const mooring = hits.find((h) => h.layer.id === "moorings-pt");
      const block = hits.find((h) => h.layer.id === "mooring-blocks-pt");
      const pick = onPickRef.current;
      if (!pick) {
        // Info mode: clicking a mooring shows its vessel/permit details; clicking a survey
        // mooring-block shows its block attributes.
        if (mooring) {
          new maplibregl.Popup({ closeButton: true, maxWidth: "260px" })
            .setLngLat(ev.lngLat)
            .setHTML(mooringPopupHTML(mooring.properties ?? {}))
            .addTo(map);
        } else if (block) {
          new maplibregl.Popup({ closeButton: true, maxWidth: "260px" })
            .setLngLat(ev.lngLat)
            .setHTML(blockPopupHTML(block.properties ?? {}))
            .addTo(map);
        } else {
          // Tapping open water reads the depth there — the touch equivalent of desktop hover
          // (touch devices have no mousemove), so depth is usable on mobile.
          probeDepthRef.current?.(ev.lngLat.lng, ev.lngLat.lat);
        }
        return;
      }
      // Apply mode: a survey mooring-block click is still informational (never a placement).
      if (!mooring && block) {
        new maplibregl.Popup({ closeButton: true, maxWidth: "260px" })
          .setLngLat(ev.lngLat)
          .setHTML(blockPopupHTML(block.properties ?? {}))
          .addTo(map);
        return;
      }
      if (mooring) {
        const p = mooring.properties ?? {};
        pick({ kind: "mooring", mooringId: String(p.id), status: String(p.status ?? "") });
        return;
      }
      pick({ kind: "point", lng: ev.lngLat.lng, lat: ev.lngLat.lat });
      // Placing the pin by tap also reads the depth there (touch has no hover to drive it).
      probeDepthRef.current?.(ev.lngLat.lng, ev.lngLat.lat);
    });
    // A pointer over an inventory dot or group marker says it can be clicked. MapLibre checks
    // the layers when the event fires, so this works for layers added later. While placing a
    // mooring the crosshair stays.
    for (const id of INVENTORY_CLICK_LAYERS) {
      map.on("mouseenter", id, () => {
        if (!onPickRef.current) map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", id, () => {
        map.getCanvas().style.cursor = onPickRef.current ? "crosshair" : "";
      });
    }
    // Live depth-on-hover: throttle pointer moves, probe the server, store latest-wins.
    const probeDepth = trailingThrottle((lng: number, lat: number) => {
      const probe = depthProbeRef.current;
      if (!probe) return;
      const seq = ++probeSeqRef.current;
      void probe(lng, lat).then((d) => {
        if (seq === probeSeqRef.current) {
          setHoverDepthM(d);
          setHoverProbed(true);
        }
      });
    }, 120);
    probeDepthRef.current = probeDepth;
    map.on("mousemove", (ev) => probeDepth(ev.lngLat.lng, ev.lngLat.lat));
    mapRef.current = map;
    return () => {
      probeDepth.cancel(); // drop any queued trailing probe before teardown
      map.remove();
      mapRef.current = null;
      readyRef.current = false;
      togglesRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-apply on data/brand change.
  useEffect(() => {
    const map = mapRef.current;
    if (map && readyRef.current) {
      applyData(map, data, brand, adminRef.current);
      togglesRef.current?.refresh(data, adminRef.current);
    }
  }, [data, brand]);

  // Apply mode reads as "placing": show a crosshair on the map canvas instead of the pan hand.
  // Keyed on whether onPick is set (apply mode). MapLibre may briefly show grabbing during an
  // active pan-drag — that's correct; the idle cursor is the crosshair.
  const applyMode = !!onPick;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    map.getCanvas().style.cursor = applyMode ? "crosshair" : "";
    return () => {
      if (mapRef.current) mapRef.current.getCanvas().style.cursor = "";
    };
  }, [applyMode, ready]);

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
        m.on("dragstart", () => { draggingRef.current = true; });
        // Live throttled re-validate as the pin moves (server validity/radius/depth catch up).
        const throttledMove = trailingThrottle((lng: number, lat: number) => {
          onCandidateMoveRef.current?.(lng, lat);
        }, 120);
        dragThrottleRef.current = throttledMove;
        m.on("drag", () => {
          const ll = m!.getLngLat();
          // Smooth: redraw the swing circle locally every frame from the last known radius.
          const r = candidateRadiusRef.current;
          const circle = r ? circlePolygon(ll.lng, ll.lat, r) : null;
          upsertSource(map, "candidate-circle", { type: "FeatureCollection", features: circle ? [circle] : [] });
          throttledMove(ll.lng, ll.lat);
          // Keep the top-center hover readout live on the pin (marker drag suppresses map mousemove).
          probeDepthRef.current?.(ll.lng, ll.lat);
        });
        m.on("dragend", () => {
          draggingRef.current = false;
          const ll = m!.getLngLat();
          onCandidateMoveRef.current?.(ll.lng, ll.lat); // final exact position
        });
        candidateMarkerRef.current = m;
      } else {
        // Don't fight the pointer mid-drag: only reposition from props when NOT dragging.
        if (!draggingRef.current) m.setLngLat([candidate.lng, candidate.lat]);
        m.getElement().querySelectorAll("svg path[fill]").forEach((p) => p.setAttribute("fill", color));
      }
    } else if (candidateMarkerRef.current) {
      dragThrottleRef.current?.cancel();
      dragThrottleRef.current = null;
      candidateMarkerRef.current.remove();
      candidateMarkerRef.current = null;
    }

    // The swing circle (only when a radius is known). This is the authoritative prop-driven
    // upsert (create / recolor / reposition); the drag handler above also upserts this same
    // source mid-drag as a transient local override for smoothness — don't "dedupe" them.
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
      dragThrottleRef.current?.cancel();
      dragThrottleRef.current = null;
      candidateMarkerRef.current?.remove();
      candidateMarkerRef.current = null;
    };
  }, []);

  return (
    <div style={{ position: "absolute", inset: 0 }}>
      <div ref={containerRef} style={{ position: "absolute", inset: 0 }} />
      {hasDepth && (
        <DepthReadout depthM={hoverProbed ? hoverDepthM : undefined} unit={depthUnitOf(data.settings.depthUnit)} />
      )}
      {hasDepth && depthOn && <DepthLegend range={data.settings.depthRange ?? null} unit={depthUnitOf(data.settings.depthUnit)} />}
    </div>
  );
}

// DepthReadout shows the surveyed depth under the pointer (top-center, clear of the left action
// overlay + the two bottom legends). undefined depthM = not probed yet; null = off-coverage.
// Exported for unit testing (pure presentational; the mousemove/drag wiring is the jsdom carve-out).
export function DepthReadout({ depthM, unit }: { depthM: number | null | undefined; unit: DepthUnit }) {
  const body =
    depthM === undefined ? (
      <span className="text-slate-400">Tap the water to read depth</span>
    ) : depthM === null ? (
      <span className="text-slate-400">No depth data</span>
    ) : (
      <span className="font-semibold text-slate-800">{formatDepth(depthM, unit)}</span>
    );
  // Bottom-center on mobile (clear of the top-left municipality chooser), top-center on desktop.
  return (
    <div className="absolute bottom-6 md:bottom-auto md:top-4 left-1/2 -translate-x-1/2 z-30 rounded-xl bg-white/90 shadow px-4 py-2 text-sm text-slate-600 pointer-events-none whitespace-nowrap">
      <span className="text-slate-500 mr-2">Depth at low tide:</span>
      {body}
    </div>
  );
}

// DepthLegend shows the color-by-depth ramp (warm shallow → blue deep). The spectrum is allocated
// NON-linearly across depth (server-side), so ticks mark where the 1–5 ft band ends (10%) and the
// 5–25 ft mooring band ends (95%) — most of the color lands on mooring depths. An intertidal
// crosshatch swatch matches the drying-area fill baked into tiles. Rendered only when a survey
// exists AND Depth is on. Bottom-right so it doesn't collide with the harbor legend.
function DepthLegend({ range, unit }: { range: { minM: number; maxM: number } | null; unit: DepthUnit }) {
  const tick = (m: number) => `${Math.round(metersToUnit(m, unit))}`;
  const deep = range ? `${Math.round(metersToUnit(range.maxM, unit))}` : "deep";
  return (
    <div className="absolute bottom-6 right-4 z-10 rounded-xl bg-white/90 shadow px-4 py-3 text-xs text-slate-600">
      <div className="font-medium text-slate-700 mb-1">Depth at low tide ({unit})</div>
      <div className="relative h-2 w-48 rounded" style={{ background: depthRampGradient() }}>
        <span className="absolute top-0 h-full border-l border-slate-600/70" style={{ left: "10%" }} />
        <span className="absolute top-0 h-full border-l border-slate-600/70" style={{ left: "95%" }} />
      </div>
      <div className="relative h-3 w-48 mt-0.5 text-[9px] text-slate-500">
        <span className="absolute left-0">{tick(DEPTH_BAND_M.floor)}</span>
        <span className="absolute -translate-x-1/2" style={{ left: "10%" }}>{tick(DEPTH_BAND_M.mooringLo)}</span>
        <span className="absolute -translate-x-1/2" style={{ left: "95%" }}>{tick(DEPTH_BAND_M.mooringHi)}</span>
        <span className="absolute right-0">{deep}</span>
      </div>
      <div className="text-[10px] text-slate-400 mt-1">most detail in the {tick(DEPTH_BAND_M.mooringLo)}–{tick(DEPTH_BAND_M.mooringHi)} {unit} mooring band</div>
      <div className="flex items-center gap-2 mt-2">
        <span className="inline-block h-3.5 w-6 rounded-sm border border-black/10" style={INTERTIDAL_CROSSHATCH} />
        <span>Intertidal — dries at low tide</span>
      </div>
    </div>
  );
}

// Candidate marker/circle color: green when valid, red when invalid, brand while unknown.
function candidateColor(valid: boolean | undefined, brand: string): string {
  if (valid === true) return "#16a34a";
  if (valid === false) return "#dc2626";
  return brand;
}

// The inventory layers a click (and the pointer cursor) responds to.
const INVENTORY_CLICK_LAYERS = ["inventory-units-pt", "inventory-groups-pt"];

function presentLayers(map: maplibregl.Map, ids: string[]): string[] {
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
function blockPopupHTML(p: Record<string, unknown>): string {
  const rows: string[] = [];
  if (p.name) rows.push(`<div><b>${esc(p.name)}</b></div>`);
  if (p.uclass) rows.push(`<div>Classification: ${esc(p.uclass)}</div>`);
  if (p.tlength != null && p.twidth != null) rows.push(`<div>Dimensions: ${esc(p.tlength)} × ${esc(p.twidth)}</div>`);
  else if (p.tlength != null) rows.push(`<div>Length: ${esc(p.tlength)}</div>`);
  else if (p.twidth != null) rows.push(`<div>Width: ${esc(p.twidth)}</div>`);
  const header = rows.length ? "" : `<div><b>Mooring block</b></div>`;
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

// addDepthRaster adds the server-rendered color-by-depth raster tile layer when the
// tenant has a survey. Inserted BELOW the lowest vector overlay (via beforeId) so the
// harbor/restricted/mooring markers stay on top; opacity ~0.6 lets the basemap show
// through. Added once (guarded). No survey → no layer.
function addDepthRaster(map: maplibregl.Map, data: MapData) {
  if (!data.settings.hasDepthSurvey) return;
  if (!map.getSource("depth-tiles"))
    map.addSource("depth-tiles", {
      type: "raster",
      tiles: [`${window.location.origin}/api/v1/map/depth-tiles/{z}/{x}/{y}.png`],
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
      tiles: [`${window.location.origin}/api/v1/map/sonar-tiles/{z}/{x}/{y}.png`],
      tileSize: 256,
    });
  if (!map.getLayer("sonar-raster")) {
    // Below depth-raster if present, else below the lowest vector overlay.
    const below = ["depth-raster", "approved-fill", "harbor-line", "restricted-fill", "mooring-field-fill", "eelgrass-line", "mooring-blocks-pt", "moorings-pt"].find((id) => map.getLayer(id));
    map.addLayer({ id: "sonar-raster", type: "raster", source: "sonar-tiles", paint: { "raster-opacity": 0.85 } }, below);
  }
}

function applyData(map: maplibregl.Map, data: MapData, brand: string, admin = false) {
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
  // "Available": one green point per top-level inventory group, labeled with its open count.
  // Only the harbor map page supplies it (inventory/mapLayer.ts builds the points). The data can
  // arrive after the map loads, so each layer starts with the person's saved choice, else the
  // default (on for the public, off for an admin).
  if (data.inventoryGroups) {
    upsertSource(map, "inventory-groups", asFC(data.inventoryGroups));
    const visibility = layerVisible(loadLayerPrefs(), "available", !admin) ? "visible" : "none";
    if (!map.getLayer("inventory-groups-pt"))
      map.addLayer({
        id: "inventory-groups-pt",
        type: "circle",
        source: "inventory-groups",
        layout: { visibility },
        paint: {
          "circle-radius": 9,
          "circle-color": ["case", [">", ["get", "open"], 0], "#16a34a", "#94a3b8"],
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
          visibility,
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
  // The unit dots: units with their own point, green when open and gray when taken, from zoom
  // 16 (the code shows from zoom 17). A group whose units all have points hides its marker from
  // zoom 16, where its dots take over; any other group keeps its marker at every zoom.
  if (data.inventoryUnits) {
    upsertSource(map, "inventory-units", asFC(data.inventoryUnits));
    const visibility = layerVisible(loadLayerPrefs(), "available", !admin) ? "visible" : "none";
    if (!map.getLayer("inventory-units-pt"))
      map.addLayer({
        id: "inventory-units-pt",
        type: "circle",
        source: "inventory-units",
        minzoom: 16,
        layout: { visibility },
        paint: {
          "circle-radius": 6,
          "circle-color": ["match", ["get", "status"], "open", "#16a34a", "#94a3b8"],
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
          visibility,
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
  if (data.inventoryGroups) {
    const zoomFilter: maplibregl.FilterSpecification = ["any", ["!", ["to-boolean", ["get", "pointed"]]], ["<", ["zoom"], 16]];
    for (const id of ["inventory-groups-pt", "inventory-groups-label"]) if (map.getLayer(id)) map.setFilter(id, zoomFilter);
  }
  // Raster backdrops (below the vector overlays). Added last so their beforeId targets (the
  // lowest overlay) already exist; guarded so each is added once. Depth first, then sonar
  // (which sits below depth-raster) so depth's translucent colors read over the sonar imagery.
  addDepthRaster(map, data);
  addSonarRaster(map, data);
}
