import { useEffect, useRef, type ReactNode } from "react";
import * as maplibregl from "maplibre-gl";
import { useBaseMap } from "./useBaseMap";
import { startView, type StartView } from "./startView";
import { renderHarborLayers, removeHarborLayers, INVENTORY_CLICK_LAYERS, presentLayers, mooringPopupHTML, blockPopupHTML, townPopupHTML, layerId, OWN_PREFIX, type HarborLayerName } from "./harborLayers";
import { applyMooringStatusFilter } from "./layerToggles";
import { townPrefix, regionDestination, REGION_CLICK_NAMES } from "./regionClick";
import { useLayerPanel } from "./useLayerPanel";
import { useMapPin, type MapPin } from "./useMapPin";
import { usePlaces, isSelectable, PLACE_AREA_LAYER, type Place } from "./usePlaces";
import { useDepthProbe } from "./useDepthProbe";
import { useTownLayers, TOWN_FILL_LAYER } from "./useTownLayers";
import { clickTarget } from "./clickTarget";
import { DepthReadout, DepthLegend } from "./DepthOverlays";
import { depthUnitOf } from "../lib/depthUnits";
import { parseTypeIds } from "../inventory/mapLayer";
import type { MapData } from "./useMapData";
import type { Bbox } from "../lib/geoBounds";

export type { MapPin } from "./useMapPin";
export type { Place } from "./usePlaces";

// MapPick is what a page gets when a person clicks the map while placing (onPick): an existing
// mooring, or a point in the water.
export type MapPick =
  | { kind: "mooring"; mooringId: string; status: string }
  | { kind: "point"; lng: number; lat: number };

export type HarborMapSize = "full" | "panel" | "thumb";

// The frame of the `fit` prop: the space kept clear on each side of the box, in pixels, and the
// closest zoom it may reach (a small town, or one point, must not fill the screen).
export const FIT_PADDING = 48;
export const FIT_MAX_ZOOM = 12;

export type HarborMapProps = {
  brand: string;
  // full: fills its positioned parent (the harbor page, the harbor editor); the layer panel
  // starts open. panel: an embedded map in a form or a record, a rounded box `height` high
  // (320 px); the layer panel starts folded. thumb: the small locator (240 px); it cannot be
  // moved or clicked, and draws the vector layers only.
  size: HarborMapSize;
  height?: number;
  // "none": no harbor data (the apex LocationPicker); `start` then says where it starts.
  layers?: "harbor" | "none";
  // The harbor (useMapData). Required for "harbor": the map waits for it.
  data?: MapData | null;
  // Where it starts (startView): this point, at FOCUS_ZOOM or closer.
  focus?: { lng: number; lat: number } | null;
  // Open the card of this mooring once, after the harbor is drawn (the town home at
  // ?mooring=<id>). A later value or new data never opens it again.
  openMooring?: string | null;
  // An explicit start view, for a map with no harbor data (layers "none").
  start?: StartView | null;
  // The viewer manages this harbor: some layer groups start off.
  admin?: boolean;
  // Choose an existing place.
  places?: Place[];
  selectedId?: string;
  onSelect?: (id: string) => void;
  // Place something new: a mooring click, or a point in the water. Sets the crosshair cursor.
  onPick?: (p: MapPick) => void;
  // The one pin (and its swing circle).
  pin?: MapPin | null;
  onPinMove?: (lng: number, lat: number) => void;
  // The inventory layers (the harbor page adds their data to `data`).
  onInventoryGroupClick?: (nodeId: string, typeIds: string[]) => void;
  onInventoryUnitClick?: (unitId: string, typeIds: string[], status: "open" | "taken") => void;
  // The towns of New England (GET /towns), for the map of the region. A click on a town that uses
  // HarborMaster calls onTownClick with path "/"; a click on another town shows its card.
  towns?: GeoJSON.FeatureCollection | null;
  // The harbors of other towns on the root map: vector layers only (prefix townPrefix(slug)),
  // the public mooring filter, no layer panel rows. A click on one of their inventory dots,
  // moorings or approved waters calls onTownClick with the page that regionDestination names.
  others?: { slug: string; brand: string; data: MapData }[];
  // A town's own map: the slug of the town of the page. Its `others` draw faded (renderHarborLayers
  // `faded`), its outline is stronger and nothing tints the water (useTownLayers), a click on its
  // own area opens nothing, and the map reports its first view (onViewChange) so the page can read
  // the other towns in it.
  currentTown?: string | null;
  onTownClick?: (t: { slug: string; name: string; path: string }) => void;
  // Frame these bounds once, when they first arrive, unless the person already moved the map
  // (a drag, a wheel zoom, a pinch or a control). A later value never moves the map again.
  fit?: Bbox | null;
  // Reports the view after each move (LocationPicker), with the box in view.
  onViewChange?: (v: { lng: number; lat: number; zoom: number; bounds: Bbox }) => void;
  // The ONLY way out to MapLibre, and only to connect useMapEditor (a drawing page). A drawing
  // page gets no information pop-ups: its clicks draw shapes.
  onReady?: (map: maplibregl.Map) => void;
  // Overlays drawn over the map (LocationPicker's center pin).
  children?: ReactNode;
  // A name for the map region (screen readers).
  label?: string;
};

// HarborMap draws EVERY map in the app (docs/superpowers/specs/2026-10-23-one-harbor-map-design.md).
// A page turns features on with props; a page never adds a source, a layer, a marker or a
// control itself. It composes the map hooks: useBaseMap (create once), renderHarborLayers,
// useLayerPanel, useTownLayers, usePlaces, useMapPin and useDepthProbe, and owns the ONE click order
// (clickTarget). Every callback is read through a ref, so a prop change never rebuilds the map.
// The raster rule: a map that draws the depth or sonar raster also draws its switch (the layer
// panel), the depth legend and the depth readout; a thumb has no panel, so it draws no raster.
// MapLibre rendering is the jsdom carve-out (convention #17): tests use test/maplibreMock.ts.
// The town's own harbor uses the prefix "" (OWN_PREFIX): `own` gives the id of one of its layers.
const own = (name: HarborLayerName) => layerId(OWN_PREFIX, name);

export function HarborMap(props: HarborMapProps) {
  const { brand, size, layers = "harbor", data, focus, admin = false, children } = props;
  const thumb = size === "thumb";
  const interactive = !thumb;
  const harbor = layers === "harbor";
  const containerRef = useRef<HTMLDivElement | null>(null);

  // Where it starts (read once: the map is created once).
  const start = harbor ? (data ? startView(data.settings, focus) : null) : (props.start ?? startView(null, focus));

  // The callbacks, read by the map's handlers.
  const propsRef = useRef(props);
  propsRef.current = props;

  const { mapRef, ready } = useBaseMap({ containerRef, start, interactive, compact: size !== "full" });

  // The harbor, drawn again when the data changes.
  useEffect(() => {
    const map = mapRef.current;
    if (map && ready && harbor && data) renderHarborLayers(map, data, brand, { rasters: !thumb });
  }, [mapRef, ready, harbor, data, brand, thumb]);

  // openMooring: the card opens once, after the harbor is drawn (the effect above ran first).
  const openedRef = useRef(false);
  const openMooring = props.openMooring;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !harbor || !data || !openMooring || openedRef.current) return;
    const f = (data.moorings as GeoJSON.FeatureCollection | undefined)?.features.find((x) => x.properties?.id === openMooring);
    const c = (f?.geometry as GeoJSON.Point | undefined)?.coordinates;
    if (!f || !c) return;
    openedRef.current = true;
    new maplibregl.Popup({ closeButton: true, maxWidth: "260px" }).setLngLat([c[0], c[1]]).setHTML(mooringPopupHTML(f.properties ?? {})).addTo(map);
  }, [mapRef, ready, harbor, data, openMooring]);

  const { depthOn } = useLayerPanel({ mapRef, ready, enabled: harbor && !thumb, data, brand, admin, startOpen: size === "full" });
  const hasDepth = harbor && !thumb && data?.settings.hasDepthSurvey === true;
  const { depthM, probe } = useDepthProbe({ mapRef, ready, enabled: hasDepth });

  // The towns drawn from `others`, and the layers of theirs that answer a click (if on the map).
  const drawnRef = useRef(new Set<string>());
  const otherClickLayers = (map: maplibregl.Map) =>
    presentLayers(map, [...drawnRef.current].flatMap((s) => REGION_CLICK_NAMES.map((n) => layerId(townPrefix(s), n))));

  useTownLayers({
    mapRef,
    ready,
    towns: interactive ? props.towns : undefined,
    current: props.currentTown,
    pointerAllowed: () => !propsRef.current.onPick,
    // Another town's harbor shows the pointer when the page opens it (onTownClick).
    pointerAt: (point) => {
      const map = mapRef.current;
      if (!map || !propsRef.current.onTownClick || drawnRef.current.size === 0) return false;
      const ids = otherClickLayers(map);
      return ids.length > 0 && map.queryRenderedFeatures(point, { layers: ids }).length > 0;
    },
  });

  // Other towns (`others`), after the towns layer in the same commit, so a town's harbor draws
  // over the towns layer. Each town has its own prefix. A town that leaves the list is removed.
  // Each layer of another town goes below the same layer of the own town (renderHarborLayers).
  const others = props.others;
  const currentTown = props.currentTown;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    const want = new Set((others ?? []).map((o) => o.slug));
    for (const slug of drawnRef.current) if (!want.has(slug)) removeHarborLayers(map, townPrefix(slug));
    for (const o of others ?? []) {
      renderHarborLayers(map, o.data, o.brand, { prefix: townPrefix(o.slug), rasters: false, faded: !!currentTown });
      applyMooringStatusFilter(map, false, townPrefix(o.slug));
    }
    drawnRef.current = want;
  }, [mapRef, ready, others, currentTown]);
  usePlaces({ mapRef, ready, places: interactive ? props.places : undefined, selectedId: props.selectedId, onSelect: props.onSelect, brand });
  useMapPin({
    mapRef,
    ready,
    pin: props.pin ? { ...props.pin, draggable: interactive && (props.pin.draggable ?? true) } : null,
    brand,
    onPinMove: props.onPinMove,
    onDrag: probe,
  });

  const probeRef = useRef(probe);
  probeRef.current = probe;

  // fit: the frame happens once, and never after the person moved the map.
  const fittedRef = useRef(false);
  const movedRef = useRef(false);
  const fit = props.fit;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !fit || fittedRef.current || movedRef.current) return;
    fittedRef.current = true;
    map.fitBounds([[fit[0], fit[1]], [fit[2], fit[3]]], { padding: FIT_PADDING, maxZoom: FIT_MAX_ZOOM, duration: 0 });
  }, [mapRef, ready, fit]);

  // The ONE click order (map/clickTarget.ts), and the pointer over a clickable inventory feature.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !interactive) return;
    const onClick = (ev: maplibregl.MapMouseEvent) => {
      const p = propsRef.current;
      const ids = [
        ...presentLayers(map, [...INVENTORY_CLICK_LAYERS.map(own), PLACE_AREA_LAYER, own("moorings-pt"), own("mooring-blocks-pt"), TOWN_FILL_LAYER]),
        ...otherClickLayers(map),
      ];
      const hits = ids.length > 0 ? map.queryRenderedFeatures(ev.point, { layers: ids }) : [];
      const find = (id: string) => hits.find((h) => h.layer.id === id);
      const unit = find(own("inventory-units-pt"));
      const group = find(own("inventory-groups-pt"));
      const area = find(PLACE_AREA_LAYER);
      const place = area ? (p.places ?? []).find((x) => x.id === area.properties?.id && isSelectable(x)) : undefined;
      const mooring = find(own("moorings-pt"));
      const block = find(own("mooring-blocks-pt"));
      // A town counts only on a map that draws the towns. A linked town counts only when the page
      // handles its click.
      const town = p.towns
        ? hits.find((h) => h.layer.id === TOWN_FILL_LAYER && !(p.currentTown && h.properties?.slug === p.currentTown))
        : undefined;
      const townSlug = town?.properties?.slug ? String(town.properties.slug) : "";
      // Another town's harbor: the page that the click opens in that town, if any.
      const dest = drawnRef.current.size > 0 ? regionDestination(hits, ev.lngLat) : null;
      const target = clickTarget({
        inventoryUnit: !!unit && !!p.onInventoryUnitClick,
        inventoryGroup: !!group && !!p.onInventoryGroupClick,
        place: !!place && !!p.onSelect,
        mooring: !!mooring,
        block: !!block,
        picking: !!p.onPick,
        drawing: !!p.onReady,
        otherTown: !!dest && !!p.onTownClick,
        town: !!town && (!townSlug || !!p.onTownClick),
      });
      const popup = (html: string) => new maplibregl.Popup({ closeButton: true, maxWidth: "260px" }).setLngLat(ev.lngLat).setHTML(html).addTo(map);
      switch (target) {
        case "inventory-unit": {
          const q = unit!.properties ?? {};
          p.onInventoryUnitClick?.(String(q.id), parseTypeIds(q.typeIds), q.status === "open" ? "open" : "taken");
          return;
        }
        case "inventory-group": {
          const q = group!.properties ?? {};
          p.onInventoryGroupClick?.(String(q.id), parseTypeIds(q.typeIds));
          return;
        }
        case "place":
          p.onSelect?.(place!.id);
          return;
        case "pick-mooring": {
          const q = mooring!.properties ?? {};
          p.onPick?.({ kind: "mooring", mooringId: String(q.id), status: String(q.status ?? "") });
          return;
        }
        case "pick-point":
          p.onPick?.({ kind: "point", lng: ev.lngLat.lng, lat: ev.lngLat.lat });
          // A tap places the pin and reads the depth there (a phone has no hover).
          probeRef.current(ev.lngLat.lng, ev.lngLat.lat);
          return;
        case "popup-mooring":
          popup(mooringPopupHTML(mooring!.properties ?? {}));
          return;
        case "popup-block":
          popup(blockPopupHTML(block!.properties ?? {}));
          return;
        case "other-town":
          p.onTownClick?.({ slug: dest!.slug, name: "", path: dest!.path });
          return;
        case "town":
          if (townSlug) p.onTownClick?.({ slug: townSlug, name: String(town!.properties?.name ?? ""), path: "/" });
          else popup(townPopupHTML(town!.properties ?? {}));
          return;
        case "depth":
          probeRef.current(ev.lngLat.lng, ev.lngLat.lat);
      }
    };
    map.on("click", onClick);
    // A pointer over an inventory dot or group marker says it can be clicked. MapLibre checks
    // the layers when the event fires, so this works for layers added later. While placing a
    // mooring the crosshair stays.
    const enter = () => {
      if (!propsRef.current.onPick) map.getCanvas().style.cursor = "pointer";
    };
    const leave = () => {
      map.getCanvas().style.cursor = propsRef.current.onPick ? "crosshair" : "";
    };
    for (const name of INVENTORY_CLICK_LAYERS) {
      map.on("mouseenter", own(name), enter);
      map.on("mouseleave", own(name), leave);
    }
    const moved = () => {
      const c = map.getCenter();
      const b = map.getBounds();
      propsRef.current.onViewChange?.({
        lng: c.lng,
        lat: c.lat,
        zoom: map.getZoom(),
        bounds: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()],
      });
    };
    map.on("moveend", moved);
    // A town's own map reports where it starts: no move has happened yet.
    if (propsRef.current.currentTown) moved();
    // The person moved the map: a drag, or a move with an input event (a wheel, a pinch, the
    // zoom buttons, the keyboard). A move by code (fitBounds, jumpTo) has no originalEvent.
    const onDrag = () => {
      movedRef.current = true;
    };
    const onMoveStart = (ev: { originalEvent?: unknown }) => {
      if (ev.originalEvent) movedRef.current = true;
    };
    map.on("dragstart", onDrag);
    map.on("movestart", onMoveStart);
    return () => {
      map.off("click", onClick);
      map.off("moveend", moved);
      map.off("dragstart", onDrag);
      map.off("movestart", onMoveStart);
      for (const name of INVENTORY_CLICK_LAYERS) {
        map.off("mouseenter", own(name), enter);
        map.off("mouseleave", own(name), leave);
      }
    };
  }, [mapRef, ready, interactive]);

  // Placing reads as "placing": a crosshair instead of the pan hand.
  const picking = interactive && !!props.onPick;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready) return;
    map.getCanvas().style.cursor = picking ? "crosshair" : "";
  }, [mapRef, ready, picking]);

  // Hand the map to a drawing page, once.
  const handedRef = useRef(false);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || handedRef.current) return;
    handedRef.current = true;
    propsRef.current.onReady?.(map);
  }, [mapRef, ready]);

  const unit = depthUnitOf(data?.settings.depthUnit);
  const overlays = (
    <>
      <div ref={containerRef} style={{ position: "absolute", inset: 0 }} />
      {hasDepth && <DepthReadout depthM={depthM} unit={unit} />}
      {hasDepth && depthOn && <DepthLegend range={data?.settings.depthRange ?? null} unit={unit} />}
      {children}
    </>
  );
  const label = props.label ?? (props.onPick ? "Map: click where the new one goes" : props.onSelect ? "Map: click a place to choose it" : "Harbor map");
  if (size === "full") {
    return (
      <div role="region" aria-label={label} style={{ position: "absolute", inset: 0 }}>
        {overlays}
      </div>
    );
  }
  const height = props.height ?? (thumb ? 240 : 320);
  return (
    <div
      role="region"
      aria-label={label}
      className={`relative w-full overflow-hidden border ${thumb ? "rounded-xl" : "rounded-lg"}`}
      style={{ height }}
    >
      {overlays}
    </div>
  );
}
