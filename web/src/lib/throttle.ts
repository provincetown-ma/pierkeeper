// trailingThrottle returns a throttled wrapper around fn: the first call fires immediately,
// subsequent calls within `ms` are coalesced and the LAST args fire once the window elapses.
// Used to rate-limit per-pointer-move work (depth probe, drag re-validate) without dropping
// the final position. Pure/testable; the MapLibre wiring that consumes it is the jsdom carve-out.
export function trailingThrottle<A extends unknown[]>(fn: (...args: A) => void, ms: number): (...args: A) => void {
  let last = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: A | null = null;
  return (...args: A) => {
    const now = Date.now();
    const elapsed = now - last;
    if (elapsed >= ms) {
      last = now;
      fn(...args);
    } else {
      pending = args;
      if (!timer) {
        timer = setTimeout(() => {
          timer = null;
          last = Date.now();
          if (pending) fn(...pending);
          pending = null;
        }, ms - elapsed);
      }
    }
  };
}
