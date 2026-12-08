import { useEffect, useState } from "react";
import { api, clientFor } from "../auth/csrf";

// useTowns reads the towns of New England (GET /towns, public, or GET /admin/towns/geojson
// when a super user toggles hidden towns on). It keeps the previous towns while reloading so the
// map never flickers. The map frame (map/MapFrame.tsx) uses it, and reads only after the first
// page that shows the one map (`enabled`).
export function useTowns(
  enabled = true,
  includeHidden = false,
  version = 0,
): { towns: GeoJSON.FeatureCollection | null; failed: boolean } {
  const [towns, setTowns] = useState<GeoJSON.FeatureCollection | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = includeHidden
          ? await clientFor(null).GET("/admin/towns/geojson", { cache: "no-store" })
          : await api.GET("/towns", version > 0 ? { cache: "no-store" } : undefined);
        if (cancelled) return;
        if (!res.response.ok || !res.data) throw new Error("towns unavailable");
        setFailed(false);
        setTowns(res.data as unknown as GeoJSON.FeatureCollection);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, includeHidden, version]);
  return { towns, failed };
}
