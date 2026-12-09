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
    selected: string | null;
    handlers: Record<string, ((...a: unknown[]) => void)[]>;
    fire: (ev: string, ...a: unknown[]) => void;
    addFeatures: (fs: Feat[]) => void;
  },
}));
vi.mock("terra-draw", () => {
  class TerraDraw {
    features: Feat[] = [];
    mode = "static";
    selected: string | null = null;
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
    updateFeatureGeometry(id: string, geometry: { type: string; coordinates: unknown }) {
      const f = this.features.find((x) => x.id === id);
      if (!f) throw new Error("Missing feature");
      f.geometry = geometry;
      this.fire("change", [id]);
    }
    clear() { this.features = []; this.selected = null; }
    selectFeature(id: string) { this.selected = id; }
  }
  const Mode = class {};
  return { TerraDraw, TerraDrawPolygonMode: Mode, TerraDrawPointMode: Mode, TerraDrawSelectMode: Mode };
});
vi.mock("terra-draw-maplibre-gl-adapter", () => ({ TerraDrawMapLibreGLAdapter: class {} }));

import { useMapEditor, type EditableFeature } from "./useMapEditor";

const point = (lng: number) => ({ type: "Point", coordinates: [lng, 42] });
const polygon = (lng: number) => ({
  type: "Polygon",
  coordinates: [[[lng, 42], [lng + 0.01, 42], [lng + 0.01, 42.01], [lng, 42]]],
});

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

  it("select-mode finish reports drags for any active target, keeps selection, and syncs coordText", () => {
    const updated: Array<{ id: string; geom: unknown }> = [];
    const { result } = renderHook(() =>
      useEditor({
        harbor: {
          kind: "harbor",
          geometry: "polygon",
          onCreate: async () => {},
          onUpdate: async (id, g) => void updated.push({ id, geom: g }),
        },
      }),
    );

    act(() => result.current.startEdit("harbor", "h1", polygon(-70) as never));
    const d = td.instance!;
    expect(d.selected).toBe(d.features[0].id);

    const moved = polygon(-71);
    d.features[0].geometry = moved;
    act(() => {
      d.fire("finish", d.features[0].id, { mode: "select" });
    });

    expect(updated).toEqual([{ id: "h1", geom: moved }]);
    expect(result.current.target).toEqual({ kind: "harbor", id: "h1" });
    expect(d.selected).toBe(d.features[0].id);
    expect(result.current.coordText).toContain("42, -71");
  });

  it("parses and updates scratch feature geometry in place without exiting edit mode", () => {
    const { result } = renderHook(() =>
      useEditor({
        mooring: { kind: "mooring", geometry: "point", onCreate: async () => {}, onUpdate: async () => {} },
      }),
    );

    act(() => result.current.startEdit("mooring", "m1", point(-70) as never));
    act(() => result.current.setCoordText("42.5, -70.9 "));

    const parsed = result.current.parseCoordText();
    expect(parsed).toEqual({ type: "Point", coordinates: [-70.9, 42.5] });

    let ok = false;
    act(() => {
      ok = result.current.setFeatureGeometry(parsed!);
    });
    expect(ok).toBe(true);
    expect(result.current.target).toEqual({ kind: "mooring", id: "m1" });
    // Preserves the user's raw typed text while updating the Terra Draw geometry.
    expect(result.current.coordText).toBe("42.5, -70.9 ");
    expect(td.instance!.features[0].geometry).toEqual({ type: "Point", coordinates: [-70.9, 42.5] });

    expect(result.current.parseCoordText("bad")).toBeNull();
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
    act(() => {
      d.fire("finish", d.features[0].id, { mode: "select" });
    });
    expect(updated).toEqual([point(-73)]);

    // clear() removes every shape and ends the edit.
    act(() => result.current.clear());
    expect(d.features).toHaveLength(0);
    expect(result.current.target).toBeNull();
  });

  it("reports editingPolygon only when editing a polygon target", () => {
    const { result } = renderHook(() =>
      useEditor({
        harbor: { kind: "harbor", geometry: "polygon", onCreate: async () => {}, onUpdate: async () => {} },
        mooring: { kind: "mooring", geometry: "point", onCreate: async () => {}, onUpdate: async () => {} },
      }),
    );

    expect(result.current.editingPolygon).toBe(false);

    act(() => result.current.startEdit("harbor", "h1", polygon(-70) as never));
    expect(result.current.editingPolygon).toBe(true);

    act(() => result.current.startEdit("mooring", "m1", point(-70) as never));
    expect(result.current.editingPolygon).toBe(false);

    act(() => result.current.exitEdit());
    expect(result.current.editingPolygon).toBe(false);
  });

  it("fires onChange during select-mode drags before finish and keeps onUpdate for drag end", () => {
    const changes: Array<{ id: string; geom: unknown }> = [];
    const updates: Array<{ id: string; geom: unknown }> = [];
    const { result } = renderHook(() =>
      useEditor({
        mooring: {
          kind: "mooring",
          geometry: "point",
          onCreate: async () => {},
          onChange: (id, g) => changes.push({ id, geom: g }),
          onUpdate: async (id, g) => void updates.push({ id, geom: g }),
        },
      }),
    );

    act(() => result.current.startEdit("mooring", "m1", point(-70) as never));
    const d = td.instance!;
    const midDrag = point(-70.005);
    d.features[0].geometry = midDrag;
    act(() => {
      d.fire("change", [d.features[0].id]);
    });

    expect(changes).toEqual([{ id: "m1", geom: midDrag }]);
    expect(updates).toEqual([]);
    expect(result.current.coordText).toContain("-70.005");

    const drop = point(-70.01);
    d.features[0].geometry = drop;
    act(() => {
      d.fire("finish", d.features[0].id, { mode: "select" });
    });
    expect(updates).toEqual([{ id: "m1", geom: drop }]);
  });
});
