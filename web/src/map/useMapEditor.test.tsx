import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useRef } from "react";
import type * as maplibregl from "maplibre-gl";

// A fake Terra Draw: it keeps a snapshot of features, records the mode, and lets the test fire
// its events. The real drawing is the jsdom carve-out (convention #17).
type Feat = { id: string; geometry: { type: string; coordinates: unknown }; properties?: Record<string, unknown> };
const td = vi.hoisted(() => ({
  instance: null as null | {
    features: Feat[];
    mode: string;
    handlers: Record<string, ((...a: unknown[]) => void)[]>;
    fire: (ev: string, ...a: unknown[]) => void;
    addFeatures: (fs: Feat[]) => void;
  },
}));
vi.mock("terra-draw", () => {
  class TerraDraw {
    features: Feat[] = [];
    mode = "static";
    handlers: Record<string, ((...a: unknown[]) => void)[]> = {};
    private n = 0;
    constructor() {
      td.instance = this;
    }
    start() {}
    stop() {}
    setMode(m: string) { this.mode = m; }
    getMode() { return this.mode; }
    on(ev: string, fn: (...a: unknown[]) => void) { (this.handlers[ev] ??= []).push(fn); }
    fire(ev: string, ...a: unknown[]) { for (const fn of this.handlers[ev] ?? []) fn(...a); }
    getSnapshot() { return this.features; }
    addFeatures(fs: Feat[]) { for (const f of fs) this.features.push({ ...f, id: `f${++this.n}` }); }
    removeFeatures(ids: string[]) { this.features = this.features.filter((f) => !ids.includes(f.id)); }
    clear() { this.features = []; }
    selectFeature() {}
  }
  const Mode = class {};
  return { TerraDraw, TerraDrawPolygonMode: Mode, TerraDrawPointMode: Mode, TerraDrawSelectMode: Mode };
});
vi.mock("terra-draw-maplibre-gl-adapter", () => ({ TerraDrawMapLibreGLAdapter: class {} }));

import { useMapEditor, type EditableFeature } from "./useMapEditor";

const point = (lng: number) => ({ type: "Point", coordinates: [lng, 42] });

function useEditor(features: Record<string, EditableFeature>) {
  const ref = useRef({} as maplibregl.Map);
  return useMapEditor({ mapRef: ref, ready: true, brand: "#000", features });
}

// drawn adds a finished shape the way Terra Draw does, then fires its finish.
function drawn(geometry: { type: string; coordinates: unknown }) {
  const d = td.instance!;
  d.addFeatures([{ id: "", geometry }]);
  d.fire("finish", d.features[d.features.length - 1].id, { mode: d.mode });
}

beforeEach(() => {
  td.instance = null;
});

describe("useMapEditor", () => {
  it("clears a normal feature after it is created", () => {
    const created: unknown[] = [];
    const { result } = renderHook(() =>
      useEditor({ pin: { kind: "pin", geometry: "point", onCreate: async (g) => void created.push(g), onUpdate: async () => {} } }),
    );
    act(() => result.current.startDraw("pin"));
    drawn(point(-70));
    expect(created).toEqual([point(-70)]);
    expect(td.instance!.features).toHaveLength(0);
  });

  it("keepOnlyLatest keeps the new shape, drops the earlier one, and reports drags", () => {
    const created: unknown[] = [];
    const updated: unknown[] = [];
    const f = (kind: string, geometry: "point" | "polygon"): EditableFeature => ({
      kind, geometry, keepOnlyLatest: true,
      onCreate: async (g) => void created.push(g),
      onUpdate: async (_id, g) => void updated.push(g),
    });
    const { result } = renderHook(() => useEditor({ marker: f("marker", "point"), zone: f("zone", "polygon") }));
    act(() => result.current.startDraw("marker"));
    drawn(point(-70));
    drawn(point(-71));
    expect(td.instance!.features.map((x) => x.geometry)).toEqual([point(-71)]);
    expect(created).toEqual([point(-70), point(-71)]);

    // A saved shape loaded for editing reports each drag at once.
    act(() => result.current.startEdit("marker", "area", point(-72) as never));
    const d = td.instance!;
    d.features[0].geometry = point(-73);
    d.fire("finish", d.features[0].id, { mode: "select" });
    expect(updated).toEqual([point(-73)]);

    // clear() removes every shape and ends the edit.
    act(() => result.current.clear());
    expect(d.features).toHaveLength(0);
    expect(result.current.target).toBeNull();
  });
});
