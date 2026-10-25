import { useCallback, useRef, useState } from "react";
import type * as maplibregl from "maplibre-gl";

// useEditorMap holds the map a drawing page gets from HarborMap's onReady, in the shape
// useMapEditor takes: `<HarborMap onReady={m.onReady} …/>` + `useMapEditor({ mapRef: m.mapRef,
// ready: m.ready, … })`.
export function useEditorMap() {
  const mapRef = useRef<maplibregl.Map | null>(null);
  const [ready, setReady] = useState(false);
  const onReady = useCallback((map: maplibregl.Map) => {
    mapRef.current = map;
    setReady(true);
  }, []);
  return { mapRef, ready, onReady };
}
