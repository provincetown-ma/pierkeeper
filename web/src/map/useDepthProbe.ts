import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type * as maplibregl from "maplibre-gl";
import { api } from "../auth/csrf";
import { trailingThrottle } from "../lib/throttle";

// fetchDepth reads the surveyed low-water depth at a point (meters), or null off-coverage. A
// failed request is null too: the readout is best-effort and must not throw on every move.
async function fetchDepth(lng: number, lat: number): Promise<number | null> {
  try {
    const { data } = await api.GET("/map/depth-at", { params: { query: { lng, lat } } });
    return data?.depthM ?? null;
  } catch {
    return null;
  }
}

// useDepthProbe drives the depth readout: it reads GET /map/depth-at under the pointer
// (throttled, 120 ms; the latest answer wins over an older one that comes back late). It works
// only when `enabled` (the harbor has a depth survey and the map is interactive). `probe` reads
// one point on demand: a tap (no hover on a phone) and the pin while it is dragged (a marker
// drag sends no map mousemove). depthM: undefined = not read yet, null = no data there.
export function useDepthProbe(opts: { mapRef: RefObject<maplibregl.Map | null>; ready: boolean; enabled: boolean }) {
  const { mapRef, ready, enabled } = opts;
  const [depthM, setDepthM] = useState<number | null | undefined>(undefined);
  const seqRef = useRef(0);
  const throttledRef = useRef<((lng: number, lat: number) => void) | null>(null);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !enabled) return;
    const throttled = trailingThrottle((lng: number, lat: number) => {
      const seq = ++seqRef.current;
      void fetchDepth(lng, lat).then((d) => {
        if (seq === seqRef.current) setDepthM(d);
      });
    }, 120);
    throttledRef.current = throttled;
    const onMove = (ev: maplibregl.MapMouseEvent) => throttled(ev.lngLat.lng, ev.lngLat.lat);
    map.on("mousemove", onMove);
    return () => {
      throttled.cancel(); // drop a queued read before teardown
      map.off("mousemove", onMove);
      throttledRef.current = null;
    };
  }, [mapRef, ready, enabled]);

  const probe = useCallback((lng: number, lat: number) => throttledRef.current?.(lng, lat), []);
  return { depthM, probe };
}
