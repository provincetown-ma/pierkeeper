import { createContext, useContext, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { HarborMap } from "./HarborMap";
import { FrameStore, type FrameMapOptions } from "./frameStore";
import { useTowns } from "./useTowns";
import { useRegionTowns } from "./useRegionTowns";
import type { FrameHarbor } from "./useOneMapLayers";
import type { Bbox } from "../lib/geoBounds";
import { contextHref, switchContext, useContextSlug } from "../tenant/context";

// The frame of the ONE map (docs/architecture/maps.md, "One map"). FrameMapProvider sits in
// tenant/ContextShell.tsx above the router, so a town switch (which mounts the pages again) does
// not touch it. It owns ONE MapLibre map, through HarborMap, for the town home and the root map.
// The pages that show it (pages/Harbor.tsx, pages/Region.tsx) hand their options to the frame
// with useFrameMap and render an empty slot; the frame moves the map into the slot. On every other
// page the map stays mounted, parked in a hidden box, and resizes when it shows again.

export const FrameStoreCtx = createContext<FrameStore | null>(null);
const FrameTownsCtx = createContext<{ towns: GeoJSON.FeatureCollection | null; failed: boolean }>({ towns: null, failed: false });

// useFrameTowns gives the towns of New England that the frame reads (GET /towns, once).
export function useFrameTowns() {
  return useContext(FrameTownsCtx);
}

// The options of a page that holds no slot (the map is parked): no callbacks, no harbor of its own.
const IDLE: FrameMapOptions = { brand: "#0f172a", layers: "none" };

// useFrameReady tells if the one map drew its style. A page fades the map in with it.
export function useFrameReady(): boolean {
  const store = useContext(FrameStoreCtx);
  return useSyncExternalStore(
    store ? store.subscribe : noSubscribe,
    () => store?.getSnapshot().mapReady ?? false,
    () => false,
  );
}
const noSubscribe = () => () => {};

export function FrameMapProvider({ children }: { children: ReactNode }) {
  const [store] = useState(() => new FrameStore());
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  // The towns are read when the first page shows the map, not on every page of the app.
  const { towns, failed } = useTowns(snap.everShown);
  const townsValue = useMemo(() => ({ towns, failed }), [towns, failed]);
  return (
    <FrameStoreCtx value={store}>
      <FrameTownsCtx value={townsValue}>
        {children}
        {/* The park: the hidden home of the map on a page that does not show it. It keeps the
            size of the window, so the map keeps its size. */}
        <div
          ref={(el) => store.setPark(el)}
          aria-hidden="true"
          data-testid="map-frame-park"
          style={{ position: "fixed", inset: 0, visibility: "hidden", pointerEvents: "none", zIndex: -1 }}
        />
        {snap.everShown ? createPortal(<MapFrame options={snap.options} attached={snap.attached} towns={towns} onStyleReady={() => store.setMapReady()} />, store.host) : null}
      </FrameTownsCtx>
    </FrameStoreCtx>
  );
}

// MapFrame renders the one HarborMap. It lives as long as the provider.
function MapFrame({ options, attached, towns, onStyleReady }: { options: FrameMapOptions | null; attached: boolean; towns: GeoJSON.FeatureCollection | null; onStyleReady: () => void }) {
  const slug = useContextSlug();
  const o = options ?? IDLE;
  // The last identity: a hidden map keeps the harbors it has read.
  const identityRef = useRef("anon");
  if (options?.identity) identityRef.current = options.identity;

  // The view after each move. The harbors of the towns in it load from zoom 11 (useRegionTowns).
  const [view, setView] = useState<{ zoom: number; bounds: Bbox } | null>(null);
  const region = useRegionTowns({ towns, view, identity: identityRef.current, exclude: slug });

  // The towns to draw: the harbors the region hook read, and the current town's own harbor from
  // the page (the page reads it as the viewer, and it replaces the public one in place).
  const data = o.data ?? null;
  const harbors = useMemo<FrameHarbor[]>(
    () => (slug && data ? [...region, { slug, brand: o.brand, data }] : region),
    [region, slug, data, o.brand],
  );

  // Only the root map that created the map may frame the active towns (HarborMap `fit`): the
  // view never jumps after that, whatever page comes next.
  const createdAtRoot = useRef<boolean | null>(null);
  if (createdAtRoot.current === null) createdAtRoot.current = !!options?.start;

  return (
    <HarborMap
      size="full"
      brand={o.brand}
      layers={o.layers ?? "harbor"}
      data={o.data}
      start={o.start}
      focus={o.focus}
      openMooring={o.openMooring}
      admin={o.admin}
      fit={createdAtRoot.current ? o.fit : null}
      label={o.label}
      locked={o.interactive === false}
      drift={o.drift}
      onStyleReady={onStyleReady}
      onPick={o.onPick}
      pin={o.pin}
      onPinMove={o.onPinMove}
      onInventoryGroupClick={o.onInventoryGroupClick}
      onInventoryUnitClick={o.onInventoryUnitClick}
      towns={towns}
      oneMap={{ current: slug, harbors, visible: attached && !!options }}
      onTownClick={({ slug: to, path }) => switchContext(contextHref(to, path))}
      onViewChange={(v) => setView({ zoom: v.zoom, bounds: v.bounds })}
    />
  );
}
