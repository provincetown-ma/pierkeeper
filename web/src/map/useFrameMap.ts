import { useCallback, useContext, useLayoutEffect, useRef, type RefCallback } from "react";
import { FrameStoreCtx } from "./MapFrame";
import type { FrameMapOptions } from "./frameStore";
import { useContextSlug } from "../tenant/context";

// The callbacks of the options. The frame gets one stable function for each, which calls the
// page's latest one, so a new function on every render of the page is not a change of options.
const CALLBACKS = ["onPick", "onPinMove", "onInventoryGroupClick", "onInventoryUnitClick"] as const;
type AnyFn = (...args: never[]) => void;

// useFrameMap is how a page shows the one map (docs/architecture/maps.md, "One map"). The page
// hands its options to the frame and renders an empty slot with the returned ref where the map
// goes:
//
//   const slot = useFrameMap({ identity, brand, data, ... });
//   <div ref={slot} style={{ position: "absolute", inset: 0 }} />
//
// The page creates no map. The frame moves its map into the slot while the page is mounted, and
// parks it, hidden, on every other page. The options go to the frame after every render, with
// the town of the page; the frame renders again only when an option changed (FrameStore).
export function useFrameMap(options: FrameMapOptions): RefCallback<HTMLElement> {
  const store = useContext(FrameStoreCtx);
  const town = useContextSlug();
  const token = useRef<symbol | null>(null);
  if (token.current === null) token.current = Symbol("frame-map-page");
  const slotEl = useRef<HTMLElement | null>(null);
  const latest = useRef(options);
  latest.current = options;
  const stable = useRef<Partial<Record<(typeof CALLBACKS)[number], AnyFn>>>({});

  useLayoutEffect(() => {
    const published: FrameMapOptions = { ...options };
    for (const k of CALLBACKS) {
      if (!options[k]) continue;
      stable.current[k] ??= (...args: never[]) => (latest.current[k] as AnyFn | undefined)?.(...args);
      (published as Record<string, unknown>)[k] = stable.current[k];
    }
    store?.setOptions(token.current!, published, town);
  });
  useLayoutEffect(() => {
    const t = token.current!;
    return () => store?.clearOptions(t);
  }, [store]);

  return useCallback(
    (el: HTMLElement | null) => {
      if (!store) return;
      if (el) {
        slotEl.current = el;
        store.attach(el);
      } else if (slotEl.current) {
        store.detach(slotEl.current);
        slotEl.current = null;
      }
    },
    [store],
  );
}
