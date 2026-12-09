import { describe, it, expect, beforeEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { server } from "../test/server";
import type { Bbox } from "../lib/geoBounds";
import { loadRegionTown, resetRegionCache, useRegionTowns, type RegionTown } from "./useRegionTowns";

// The towns of the region (GET /towns): a linked town has a slug and a color. Each linked town is
// a small square around its harbor, 0.1 degree wide, so a view picks the towns it meets.
const square = (lng: number, lat: number): GeoJSON.Polygon => ({
  type: "Polygon",
  coordinates: [[[lng - 0.05, lat - 0.05], [lng + 0.05, lat - 0.05], [lng + 0.05, lat + 0.05], [lng - 0.05, lat + 0.05], [lng - 0.05, lat - 0.05]]],
});
const town = (slug: string | null, lng: number, lat: number, color?: string): GeoJSON.Feature => ({
  type: "Feature",
  geometry: square(lng, lat),
  properties: slug ? { name: slug, slug, color } : { name: "Rockport" },
});
const GLOU: [number, number] = [-70.66, 42.61];
const PTOWN: [number, number] = [-70.2, 42.05];
const towns: GeoJSON.FeatureCollection = {
  type: "FeatureCollection",
  features: [town("glou", ...GLOU, "#b91c1c"), town("ptown", ...PTOWN, "#0369a1"), town(null, -70.62, 42.66)],
};
// A view around one point; zoom 12 unless named.
const at = ([lng, lat]: [number, number], zoom = 12): { zoom: number; bounds: Bbox } => ({
  zoom,
  bounds: [lng - 0.02, lat - 0.02, lng + 0.02, lat + 0.02],
});

// Each town's harbor (GET /<slug>/api/v1/map) and its inventory (GET /<slug>/api/v1/inventory/
// available). calls counts each request by its path.
let calls: Record<string, number>;
const mapOf = (slug: string) => ({
  settings: { centerLng: 0, centerLat: 0, zoom: 12 },
  moorings: { type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "Point", coordinates: [0, 0] }, properties: { id: `${slug}-m1` } }] },
  restrictedAreas: null,
  mooringFields: null,
});
const inventory = [{ permitTypeId: "pt-1", permitTypeName: "Kayak rack", slug: "kayak-rack", nodes: [] }];
function serve(slug: string, map: () => Response = () => HttpResponse.json(mapOf(slug))) {
  server.use(
    http.get(`*/${slug}/api/v1/map`, () => {
      calls[`${slug}/map`] = (calls[`${slug}/map`] ?? 0) + 1;
      return map();
    }),
    http.get(`*/${slug}/api/v1/inventory/available`, () => {
      calls[`${slug}/inventory`] = (calls[`${slug}/inventory`] ?? 0) + 1;
      return HttpResponse.json(inventory);
    }),
  );
}

type Props = { towns: GeoJSON.FeatureCollection | null; view: { zoom: number; bounds: Bbox } | null; identity: string };
const mount = (initial: Props) => renderHook((p: Props) => useRegionTowns(p), { initialProps: initial });
const slugs = (others: RegionTown[]) => others.map((o) => o.slug);

beforeEach(() => {
  resetRegionCache();
  calls = {};
  serve("glou");
  serve("ptown");
});

describe("useRegionTowns (the harbors of the towns in view on the root map)", () => {
  it("loads nothing below zoom 11", async () => {
    const { result, rerender } = mount({ towns, view: at(GLOU, 10), identity: "a" });
    expect(result.current).toEqual([]);
    // A positive signal: at zoom 11 Provincetown loads. Gloucester, seen at zoom 10, never did.
    rerender({ towns, view: at(PTOWN, 11), identity: "a" });
    await waitFor(() => expect(slugs(result.current)).toEqual(["ptown"]));
    expect(calls["glou/map"]).toBeUndefined();
  });

  it("loads a linked town in view at zoom 11, with its brand color and its inventory", async () => {
    const { result } = mount({ towns, view: at(GLOU, 11), identity: "a" });
    await waitFor(() => expect(result.current).toHaveLength(1));
    const [glou] = result.current;
    expect(glou.slug).toBe("glou");
    expect(glou.brand).toBe("#b91c1c");
    expect(glou.data.moorings).toEqual(mapOf("glou").moorings);
    expect(glou.data.inventoryGroups).toBeDefined();
    expect(glou.data.inventoryTypes).toEqual([{ id: "pt-1", name: "Kayak rack", slug: "kayak-rack" }]);
    expect(calls).toEqual({ "glou/map": 1, "glou/inventory": 1 });
  });

  it("never loads a town out of view or a town that does not use PierKeeper", async () => {
    // The view holds Gloucester and the unlinked town (Rockport), not Provincetown.
    const view = { zoom: 11, bounds: [-70.7, 42.55, -70.55, 42.7] as Bbox };
    const { result } = mount({ towns, view, identity: "a" });
    await waitFor(() => expect(slugs(result.current)).toEqual(["glou"]));
    expect(calls["ptown/map"]).toBeUndefined();
    expect(Object.keys(calls).sort()).toEqual(["glou/inventory", "glou/map"]);
  });

  it("does not ask again for a town it read (pan away and back, and a new mount)", async () => {
    const { result, rerender, unmount } = mount({ towns, view: at(GLOU), identity: "a" });
    await waitFor(() => expect(slugs(result.current)).toEqual(["glou"]));
    rerender({ towns, view: at(PTOWN), identity: "a" });
    await waitFor(() => expect(slugs(result.current)).toEqual(["ptown", "glou"]));
    rerender({ towns, view: at(GLOU), identity: "a" });
    await waitFor(() => expect(slugs(result.current)).toEqual(["glou", "ptown"]));
    unmount();
    // The page opens again in the same session: the cache answers.
    const again = mount({ towns, view: at(GLOU), identity: "a" });
    await waitFor(() => expect(slugs(again.result.current)).toEqual(["glou"]));
    expect(calls).toEqual({ "glou/map": 1, "glou/inventory": 1, "ptown/map": 1, "ptown/inventory": 1 });
  });

  it("keeps the six towns seen most recently and drops the first one seen", async () => {
    const seven = ["t1", "t2", "t3", "t4", "t5", "t6", "t7"];
    const place = (i: number): [number, number] => [-71 + i, 42];
    const many: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: seven.map((s, i) => town(s, ...place(i), "#123456")) };
    for (const s of seven) serve(s);
    const { result, rerender } = mount({ towns: many, view: at(place(0)), identity: "a" });
    await waitFor(() => expect(slugs(result.current)).toEqual(["t1"]));
    for (let i = 1; i < seven.length; i++) {
      rerender({ towns: many, view: at(place(i)), identity: "a" });
      await waitFor(() => expect(slugs(result.current)[0]).toBe(seven[i]));
    }
    expect(slugs(result.current)).toEqual(["t7", "t6", "t5", "t4", "t3", "t2"]);
    // t1 comes back from the cache, and t2 (now the least recently seen) goes.
    rerender({ towns: many, view: at(place(0)), identity: "a" });
    await waitFor(() => expect(slugs(result.current)).toEqual(["t1", "t7", "t6", "t5", "t4", "t3"]));
    expect(calls["t1/map"]).toBe(1);
  });

  it("leaves out a town whose harbor fails to load, keeps the others, and does not ask again", async () => {
    serve("glou", () => new HttpResponse(null, { status: 500 }));
    const view = { zoom: 11, bounds: [-70.7, 42.0, -70.1, 42.7] as Bbox }; // both towns
    const { result, rerender, unmount } = mount({ towns, view, identity: "a" });
    await waitFor(() => expect(slugs(result.current)).toEqual(["ptown"]));
    // The cached read of Gloucester has answered (null) and the hook has used the answer.
    await act(async () => {
      expect(await loadRegionTown("a", "glou")).toBeNull();
    });
    expect(slugs(result.current)).toEqual(["ptown"]);
    rerender({ towns, view: at(GLOU), identity: "a" });
    unmount();
    const again = mount({ towns, view: at(GLOU), identity: "a" });
    await act(async () => {
      await loadRegionTown("a", "glou");
    });
    expect(again.result.current).toEqual([]);
    expect(calls["glou/map"]).toBe(1);
  });

  it("reads each town again for a new identity", async () => {
    const { result, rerender } = mount({ towns, view: at(GLOU), identity: "a" });
    await waitFor(() => expect(slugs(result.current)).toEqual(["glou"]));
    const first = result.current[0].data;
    rerender({ towns, view: at(GLOU), identity: "b" });
    await waitFor(() => expect(calls["glou/map"]).toBe(2));
    await waitFor(() => expect(result.current[0]?.data).not.toBe(first));
    expect(slugs(result.current)).toEqual(["glou"]);
  });

  it("gives the same array while nothing changes", async () => {
    const { result, rerender } = mount({ towns, view: at(GLOU), identity: "a" });
    await waitFor(() => expect(slugs(result.current)).toEqual(["glou"]));
    const before = result.current;
    rerender({ towns, view: at([GLOU[0] + 0.001, GLOU[1]]), identity: "a" });
    expect(result.current).toBe(before);
  });
});
