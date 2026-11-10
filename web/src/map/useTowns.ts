import { useEffect, useState } from "react";
import { api } from "../auth/csrf";

// useTowns reads the towns of New England once (GET /towns, public). It gives null until the
// answer arrives, and `failed` when the read fails. The map frame (map/MapFrame.tsx) uses it, and
// reads only after the first page that shows the one map (`enabled`).
export function useTowns(enabled = true): { towns: GeoJSON.FeatureCollection | null; failed: boolean } {
  const [towns, setTowns] = useState<GeoJSON.FeatureCollection | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void (async () => {
      try {
        const { data, response } = await api.GET("/towns");
        if (cancelled) return;
        if (!response.ok || !data) throw new Error("towns unavailable");
        setTowns(data as unknown as GeoJSON.FeatureCollection);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled]);
  return { towns, failed };
}
