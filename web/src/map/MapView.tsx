import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import { depthRampGradient, INTERTIDAL_CROSSHATCH, DEPTH_BAND_M } from "./featureStyles";
import { addLayerToggles, type LayerToggles } from "./layerToggles";
import { circlePolygon } from "../lib/circle";
import { depthUnitOf, metersToUnit, formatDepth, type DepthUnit } from "../lib/depthUnits";
import { trailingThrottle } from "../lib/throttle";
import type { MapData } from "./useMapData";
import { parseTypeIds } from "../inventory/mapLayer";
import { useBaseMap } from "./useBaseMap";
import { startView } from "./startView";
import { renderHarborLayers, INVENTORY_CLICK_LAYERS, presentLayers, upsertSource, mooringPopupHTML, blockPopupHTML } from "./harborLayers";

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
  // The inventory layers: a click on a group marker or a unit dot, with the permit types that
  // sell it. The caller opens its apply form there.
  onInventoryGroupClick?: (nodeId: string, permitTypeIds: string[]) => void;
  onInventoryUnitClick?: (unitId: string, permitTypeIds: string[], status: "open" | "taken") => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [start] = useState(() => startView(data.settings));
  const { mapRef, ready } = useBaseMap({ containerRef, start });
  const readyRef = useRef(false);
  readyRef.current = ready;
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

  // Once the map has loaded: draw the harbor, add the layer panel, and wire the clicks.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    renderHarborLayers(map, dataRef.current, brand);
    // "Map layers" panel — a row (checkbox + color swatch) per data-bearing layer group
    // (harbor, restricted, mooring fields, moorings, depth, eelgrass, mooring blocks).
    // The control restores each layer's saved on/off choice and seeds the depth legend
    // via onDepthToggle (respecting a persisted "depth off"), so no separate seed here.
    togglesRef.current = addLayerToggles(map, { data: dataRef.current, brand, admin: adminRef.current, onDepthToggle: setDepthOn });
    map.on("click", (ev) => {
      // The inventory layers come first: a unit dot, else a group marker, opens the apply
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
    return () => {
      probeDepth.cancel(); // drop any queued trailing probe before teardown
      togglesRef.current = null;
    };
    // Runs once per map: everything it reads lives in refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  // Re-apply on data/brand change.
  useEffect(() => {
    const map = mapRef.current;
    if (map && readyRef.current) {
      renderHarborLayers(map, data, brand);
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

