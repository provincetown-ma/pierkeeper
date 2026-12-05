import { useEffect, useSyncExternalStore, type RefObject } from "react";

// The lower right corner of the screen holds the feedback button (#25). A map legend in that
// corner registers itself here with useCornerObstacle. The button reads useCornerInset and moves
// above the legend on a wide screen, so it never covers the legend.

let inset = 0;
const listeners = new Set<() => void>();

function publish(next: number) {
  if (next === inset) return;
  inset = next;
  for (const l of listeners) l();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** The distance in CSS pixels from the bottom of the window to the top of the obstacle in the
 *  lower right corner. 0 when there is none. */
export function useCornerInset(): number {
  return useSyncExternalStore(subscribe, () => inset, () => 0);
}

/** Registers the element as the obstacle in the lower right corner while it is mounted. It
 *  measures again when the element or the window changes size. */
export function useCornerObstacle(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => publish(Math.max(0, Math.ceil(window.innerHeight - el.getBoundingClientRect().top)));
    measure();
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", measure);
      publish(0);
    };
  }, [ref]);
}
