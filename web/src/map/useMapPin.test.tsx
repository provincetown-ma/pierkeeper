import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { useRef } from "react";
import type maplibregl from "maplibre-gl";

vi.mock("maplibre-gl", async () => (await import("../test/maplibreMock")).maplibreModule);

import { useMapPin, pinColor, PIN_CIRCLE, type MapPin } from "./useMapPin";
import { mapMock, FakeMap } from "../test/maplibreMock";

function usePinOn(map: FakeMap, pin: MapPin | null, onPinMove?: (lng: number, lat: number) => void) {
  const ref = useRef(map as unknown as maplibregl.Map);
  useMapPin({ mapRef: ref, ready: true, pin, brand: "#0ea5e9", onPinMove });
}

beforeEach(() => mapMock.reset());

describe("useMapPin", () => {
  it("colors the pin from validity", () => {
    expect(pinColor(true, "#000")).toBe("#16a34a");
    expect(pinColor(false, "#000")).toBe("#dc2626");
    expect(pinColor(null, "#000")).toBe("#000");
  });

  it("draws a draggable pin with its swing circle, and reports the drop", () => {
    const map = new FakeMap({});
    const moves: [number, number][] = [];
    renderHook(() => usePinOn(map, { lng: -70, lat: 42, radiusM: 20, draggable: true }, (lng, lat) => moves.push([lng, lat])));
    const marker = mapMock.markers[0];
    expect(marker.draggable).toBe(true);
    const circle = map.getSource(PIN_CIRCLE)?.data as GeoJSON.FeatureCollection;
    expect(circle.features).toHaveLength(1);
    // Drag: the circle follows the pin at once; the drop reports the exact position.
    marker.setLngLat([-70.01, 42.01]);
    for (const h of marker.handlers.filter((x) => x.event === "drag" || x.event === "dragend")) h.fn();
    const moved = (map.getSource(PIN_CIRCLE)?.data as GeoJSON.FeatureCollection).features[0] as GeoJSON.Feature<GeoJSON.Polygon>;
    expect(moved.geometry.coordinates[0][0][0]).toBeCloseTo(-70.01, 2);
    expect(moves.at(-1)).toEqual([-70.01, 42.01]);
  });

  it("makes a fixed pin when draggable is false, and removes it with the pin", () => {
    const map = new FakeMap({});
    const { rerender } = renderHook(({ pin }: { pin: MapPin | null }) => usePinOn(map, pin), {
      initialProps: { pin: { lng: -70, lat: 42, draggable: false } as MapPin | null },
    });
    const marker = mapMock.markers[0];
    expect(marker.draggable).toBe(false);
    expect(marker.handlers).toHaveLength(0);
    rerender({ pin: null });
    expect(marker.onMap).toBe(false);
  });
});
