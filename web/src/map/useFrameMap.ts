import { useCallback, useContext, useLayoutEffect, useRef, type RefCallback } from "react";
import { FrameStoreCtx } from "./MapFrame";
import type { FrameMapOptions } from "./frameStore";

// useFrameMap is how a page shows the one map (docs/architecture/maps.md, "One map"). The page
// hands its options to the frame and renders an empty slot with the returned ref where the map
// goes:
//
//   const slot = useFrameMap({ identity, brand, data, ... });
//   <div ref={slot} style={{ position: "absolute", inset: 0 }} />
//
// The page creates no map. The frame moves its map into the slot while the page is mounted, and
// parks it, hidden, on every other page. The options go to the frame after every render.
export function useFrameMap(options: FrameMapOptions): RefCallback<HTMLElement> {
  const store = useContext(FrameStoreCtx);
  const token = useRef<symbol | null>(null);
  if (token.current === null) token.current = Symbol("frame-map-page");
  const slotEl = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    store?.setOptions(token.current!, options);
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
