import type { Bbox } from "../lib/geoBounds";
import type { MapPin } from "./useMapPin";
import type { MapData } from "./useMapData";
import type { MapPick } from "./HarborMap";
import type { StartView } from "./startView";

export type FlyToPadding =
  | number
  | {
      top: number;
      right: number;
      bottom: number;
      left: number;
    };

export type FlyToTarget =
  | { center: [number, number]; zoom: number; seq: number }
  | { bbox: Bbox; padding?: FlyToPadding; maxZoom?: number; seq: number };

// What a page hands to the one map (useFrameMap). The frame adds the towns, the other harbors,
// the current town and the clicks on a town.
export type FrameMapOptions = {
  // Who looks (the cache of the other towns' harbors is by identity). Undefined while the page
  // does not know yet (the sign-in check is running): the frame keeps the last identity.
  identity?: string;
  brand: string;
  // "none" at the root: the towns only. Default "harbor": the current town's harbor.
  layers?: "harbor" | "none";
  // The current town's harbor (the page reads it). Null or absent while it loads.
  data?: MapData | null;
  // Where the map starts at the root. It applies only when the frame creates the map.
  start?: StartView | null;
  focus?: { lng: number; lat: number } | null;
  openMooring?: string | null;
  admin?: boolean;
  // Frame these bounds once, only when the root map created the map (HarborMap `fit`).
  fit?: Bbox | null;
  label?: string;
  // false: the map shows but nobody can use it (HarborMap `locked`). Default true.
  interactive?: boolean;
  // The camera drifts slowly along the coast (HarborMap `drift`).
  drift?: boolean;
  // Base map style ("osm" by default, or "chart" for the Tideline nautical chart).
  baseStyle?: "chart" | "osm";
  // Draw Tideline town circle marks and selected halo instead of opaque Census fills.
  showTownMarks?: boolean;
  // Selected town geoid or slug highlighted on the chart.
  selectedTown?: string | null;
  // Select a town on click instead of navigating immediately.
  onSelectTown?: (feature: GeoJSON.Feature) => void;
  // Smooth camera transition triggered when seq changes.
  flyTo?: FlyToTarget | null;
  onPick?: (p: MapPick) => void;
  pin?: MapPin | null;
  onPinMove?: (lng: number, lat: number) => void;
  onInventoryGroupClick?: (nodeId: string, typeIds: string[]) => void;
  onInventoryUnitClick?: (unitId: string, typeIds: string[], status: "open" | "taken") => void;
};

export type FrameSnapshot = {
  // The options of the page that shows the big map now, or null.
  options: FrameMapOptions | null;
  // The town of that page (null at the root). After a town switch the frame renders once with
  // the new town and the options of the old page: it must not draw them as the new town's.
  town: string | null;
  // A page holds the map slot: the map shows.
  attached: boolean;
  // A page showed the map at least once: the frame creates the map, and keeps it.
  everShown: boolean;
  // The map drew its style at least once: a page fades the map in.
  mapReady: boolean;
};

// FrameStore connects the pages with the one map. The map lives in `host`, a div that the
// store moves: into the slot of the page that shows the big map, else into the hidden park. So
// the map is never created again, and its DOM position is the position the page gives it (the
// page panels sit over it as before). A page registers with a token; only the last token that
// set options can clear them, so the registration of a page that leaves in the same commit as the
// page that arrives does not clear the new options.
export class FrameStore {
  readonly host: HTMLElement;
  private park: HTMLElement | null = null;
  private slot: HTMLElement | null = null;
  private token: symbol | null = null;
  private snap: FrameSnapshot = { options: null, town: null, attached: false, everShown: false, mapReady: false };
  private listeners = new Set<() => void>();

  constructor() {
    this.host = document.createElement("div");
    this.host.style.position = "absolute";
    this.host.style.inset = "0";
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  getSnapshot = () => this.snap;

  setPark = (el: HTMLElement | null) => {
    this.park = el;
    this.place();
  };
  attach(slot: HTMLElement) {
    this.slot = slot;
    this.place();
    this.update({ attached: true });
  }
  detach(slot: HTMLElement) {
    if (this.slot !== slot) return;
    this.slot = null;
    this.place();
    this.update({ attached: false });
  }
  setMapReady() {
    if (!this.snap.mapReady) this.update({ mapReady: true });
  }
  // A page calls this after every render. Options equal to the last ones change nothing, so
  // a render of the page (a key in a form) does not render the map again.
  setOptions(token: symbol, options: FrameMapOptions, town: string | null) {
    this.token = token;
    if (this.snap.options && this.snap.town === town && sameOptions(this.snap.options, options)) return;
    this.update({ options, town });
  }
  clearOptions(token: symbol) {
    if (this.token !== token) return;
    this.token = null;
    this.update({ options: null, town: null });
  }

  private place() {
    const parent = this.slot ?? this.park;
    if (parent && this.host.parentNode !== parent) parent.appendChild(this.host);
  }
  private update(patch: Partial<FrameSnapshot>) {
    const next = { ...this.snap, ...patch };
    next.everShown = this.snap.everShown || (next.attached && next.options !== null);
    this.snap = next;
    for (const fn of this.listeners) fn();
  }
}

// sameOptions compares two sets of options: each value by identity, and the small value objects
// (the pin, the focus, the start view) by their fields. useFrameMap gives the callbacks a stable
// identity.
export function sameOptions(a: FrameMapOptions, b: FrameMapOptions): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof FrameMapOptions>;
  for (const k of keys) {
    const x = a[k];
    const y = b[k];
    if (Object.is(x, y)) continue;
    if ((k === "pin" || k === "focus" || k === "start" || k === "flyTo") && x && y && sameFields(x as object, y as object)) continue;
    return false;
  }
  return true;
}

function sameFields(x: object, y: object): boolean {
  const xs = Object.entries(x);
  if (xs.length !== Object.keys(y).length) return false;
  return xs.every(([k, v]) => {
    const w = (y as Record<string, unknown>)[k];
    return sameValue(v, w);
  });
}

function sameValue(v: unknown, w: unknown): boolean {
  if (Object.is(v, w)) return true;
  if (Array.isArray(v) && Array.isArray(w)) {
    return v.length === w.length && v.every((e, i) => Object.is(e, w[i]));
  }
  if (typeof v === "object" && v !== null && typeof w === "object" && w !== null && !Array.isArray(w)) {
    return sameFields(v, w);
  }
  return false;
}
