import { useEffect, useSyncExternalStore, type RefObject } from "react";

// The lower right corner of the screen holds the feedback button (#25). A map legend or narrow
// bottom sheet registers itself here so the button moves above it without covering it.

function createInsetChannel() {
  let value = 0;
  const entries = new Map<symbol, number>();
  const listeners = new Set<() => void>();

  function recompute() {
    let max = 0;
    for (const v of entries.values()) {
      if (v > max) max = v;
    }
    if (max === value) return;
    value = max;
    for (const l of listeners) l();
  }

  function setEntry(key: symbol, next: number) {
    entries.set(key, next);
    recompute();
  }

  function removeEntry(key: symbol) {
    entries.delete(key);
    recompute();
  }

  function subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  }

  function useInset(): number {
    return useSyncExternalStore(subscribe, () => value, () => 0);
  }

  function useObstacle(ref: RefObject<HTMLElement | null>, measureValue: (el: HTMLElement) => number) {
    useEffect(() => {
      const el = ref.current;
      if (!el) return;
      const key = Symbol();
      const measure = () => setEntry(key, measureValue(el));
      measure();
      const ro = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
      ro?.observe(el);
      window.addEventListener("resize", measure);
      return () => {
        ro?.disconnect();
        window.removeEventListener("resize", measure);
        removeEntry(key);
      };
    }, [ref, measureValue]);
  }

  return { useInset, useObstacle };
}

const cornerChannel = createInsetChannel();
const bottomSheetChannel = createInsetChannel();

const measureCorner = (el: HTMLElement) =>
  Math.max(0, Math.ceil(window.innerHeight - el.getBoundingClientRect().top));

const measureBottomSheet = (el: HTMLElement) =>
  window.innerWidth < 768 ? Math.max(0, Math.ceil(window.innerHeight - el.getBoundingClientRect().top)) : 0;

/** The distance in CSS pixels from the bottom of the window to the top of the obstacle in the
 *  lower right corner. 0 when there is none. */
export const useCornerInset = cornerChannel.useInset;

/** Registers the element as the obstacle in the lower right corner while it is mounted. */
export function useCornerObstacle(ref: RefObject<HTMLElement | null>) {
  cornerChannel.useObstacle(ref, measureCorner);
}

/** The distance in CSS pixels from the bottom of a narrow window to the top of an open bottom sheet. */
export const useBottomSheetInset = bottomSheetChannel.useInset;

/** Registers a bottom sheet on narrow viewports so floating controls clear its top edge. */
export function useBottomSheetObstacle(ref: RefObject<HTMLElement | null>) {
  bottomSheetChannel.useObstacle(ref, measureBottomSheet);
}
