import { useEffect, type RefObject } from "react";
import type * as maplibregl from "maplibre-gl";
import { prefersReducedMotion } from "../lib/reducedMotion";

// The slow drift of the map behind the landing page (FrameMapOptions `drift`). The camera moves
// along the coast of New England, from one waypoint to the next, and back, at a constant speed.
// It never changes the zoom. It stops with prefers-reduced-motion, while the tab is hidden, and
// when `enabled` turns false (the map stays where it is: `map.stop()` keeps the camera).
export const DRIFT_COAST: [number, number][] = [
  [-72.9, 41.3], // Long Island Sound
  [-71.4, 41.5], // Rhode Island
  [-70.3, 41.8], // Cape Cod
  [-70.9, 42.6], // Cape Ann
  [-70.3, 43.6], // Casco Bay
  [-68.9, 44.3], // Penobscot Bay
];
// Degrees per second. The first leg of the coast takes about a minute and a half.
export const DRIFT_SPEED = 0.02;
const MIN_MS = 20_000;
const MAX_MS = 240_000;

export function driftDuration(from: { lng: number; lat: number }, to: [number, number]): number {
  const ms = (Math.hypot(to[0] - from.lng, to[1] - from.lat) / DRIFT_SPEED) * 1000;
  return Math.min(MAX_MS, Math.max(MIN_MS, ms));
}

function nearest(c: { lng: number; lat: number }): number {
  let best = 0;
  let bestD = Infinity;
  DRIFT_COAST.forEach((w, i) => {
    const d = Math.hypot(w[0] - c.lng, w[1] - c.lat);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

export function useMapDrift({ mapRef, ready, enabled }: { mapRef: RefObject<maplibregl.Map | null>; ready: boolean; enabled: boolean }) {
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !enabled || prefersReducedMotion()) return;
    let off = false; // the effect ended
    let paused = document.hidden;
    let index = nearest(map.getCenter());
    let step = 1;

    const leg = () => {
      if (off || paused) return;
      const target = DRIFT_COAST[index];
      map.easeTo({ center: target, duration: driftDuration(map.getCenter(), target), easing: (t: number) => t, essential: false });
      if (index + step < 0 || index + step >= DRIFT_COAST.length) step = -step;
      index += step;
    };
    // A leg ended (a stop also fires moveend: `paused` and `off` say to ignore it).
    const onEnd = () => leg();
    const onVisibility = () => {
      paused = document.hidden;
      if (paused) {
        map.stop();
      } else {
        index = nearest(map.getCenter());
        leg();
      }
    };
    map.on("moveend", onEnd);
    document.addEventListener("visibilitychange", onVisibility);
    leg();
    return () => {
      off = true;
      map.off("moveend", onEnd);
      document.removeEventListener("visibilitychange", onVisibility);
      try {
        map.stop();
      } catch {
        /* the map was removed first */
      }
    };
  }, [mapRef, ready, enabled]);
}
