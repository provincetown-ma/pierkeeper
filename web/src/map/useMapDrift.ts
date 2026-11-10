import { useEffect, type RefObject } from "react";
import type * as maplibregl from "maplibre-gl";
import { prefersReducedMotion } from "../lib/reducedMotion";

// The slow drift of the map behind the landing page (FrameMapOptions `drift`). The camera moves
// along the coast of New England, from one waypoint to the next, and back, at a constant speed
// over the screen.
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
// Degrees per second at DRIFT_ZOOM. The first leg of the coast takes about a minute and a half.
// At another zoom the speed changes with the scale of the map, so the map moves over the screen
// at the same slow pace (a visitor can come back from /explore at any zoom).
export const DRIFT_SPEED = 0.02;
export const DRIFT_ZOOM = 6;
const MIN_MS = 20_000;
// The camera is at a waypoint when it is this close, in degrees.
const AT_WAYPOINT = 1e-6;

export function driftDuration(from: { lng: number; lat: number }, to: [number, number], zoom: number = DRIFT_ZOOM): number {
  const speed = DRIFT_SPEED * 2 ** (DRIFT_ZOOM - zoom);
  return Math.max(MIN_MS, (Math.hypot(to[0] - from.lng, to[1] - from.lat) / speed) * 1000);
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
    let starting = false; // easeTo is running: it stops the last move, which fires moveend

    // Move to the waypoint `index`. The next waypoint is chosen only when the camera is at this
    // one, so a moveend that is not the end of a leg (a resize of the window, a move by code)
    // continues the same leg and skips no waypoint.
    const leg = () => {
      if (off || paused || starting) return;
      const c = map.getCenter();
      const at = DRIFT_COAST[index];
      if (Math.hypot(at[0] - c.lng, at[1] - c.lat) < AT_WAYPOINT) {
        if (index + step < 0 || index + step >= DRIFT_COAST.length) step = -step;
        index += step;
      }
      const target = DRIFT_COAST[index];
      starting = true;
      try {
        map.easeTo({ center: target, duration: driftDuration(c, target, map.getZoom()), easing: (t: number) => t, essential: false });
      } finally {
        starting = false;
      }
    };
    // A move ended (a stop also fires moveend: `paused` and `off` say to ignore it).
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
