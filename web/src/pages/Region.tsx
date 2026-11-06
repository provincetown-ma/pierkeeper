import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useAuth, type MembershipList } from "../auth/AuthProvider";
import { activityBounds, type Bbox } from "../lib/geoBounds";
import { HarborMap } from "../map/HarborMap";
import type { StartView } from "../map/startView";
import { useRegionTowns } from "../map/useRegionTowns";
import { contextHref, switchContext } from "../tenant/context";

// The view that frames New England (CT, RI, MA, NH, VT and ME).
const NEW_ENGLAND: StartView = { center: [-70.9, 43.2], zoom: 6 };

// Region is the map of the towns at the root, for a signed-in person. Opening "/" never
// redirects: the landing by role applies only at sign-in (auth/landing.ts). Every New England
// town is on the map (GET /towns). The map starts on New England. When the person holds a permit
// or an application in a town (GET /auth/memberships, hasActivity), it then frames those towns,
// once, and not after the person moved the map (HarborMap `fit`). A click on a town that uses
// HarborMaster opens that town with switchContext, so the page does not load again; a click on
// another town shows its card (HarborMap). At zoom 11 or more the map also draws the harbor of
// each town in view that uses HarborMaster (useRegionTowns, at most six). A click on one of its
// moorings, inventory dots or approved waters opens that town at that page (regionDestination).
export default function Region() {
  usePageTitle("Map");
  const [towns, setTowns] = useState<GeoJSON.FeatureCollection | null>(null);
  const [failed, setFailed] = useState(false);
  const { me, fetchMemberships } = useAuth();
  const [memberships, setMemberships] = useState<MembershipList | null>(null);

  // Load the towns once.
  useEffect(() => {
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
  }, []);

  // Load the memberships once, for the frame. With none (or an error) the map stays on New England.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const ml = await fetchMemberships().catch(() => null);
      if (!cancelled) setMemberships(ml);
    })();
    return () => {
      cancelled = true;
    };
    // Run once on mount: the auth-context fns are recreated each render, so listing them as deps
    // would re-run the effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fit = useMemo(() => activityBounds(towns, memberships?.municipalities ?? []), [towns, memberships]);

  // The view after each move. The harbors of the towns in it load from zoom 11 (useRegionTowns).
  // The list changes only when a town comes or goes, so the map does not draw it again on a pan.
  const [view, setView] = useState<{ zoom: number; bounds: Bbox } | null>(null);
  const others = useRegionTowns({ towns, view, identity: me?.id ?? "anon" });

  return (
    <div style={{ position: "absolute", inset: 0, overflow: "hidden" }}>
      <HarborMap
        size="full"
        layers="none"
        brand="#0f172a"
        start={NEW_ENGLAND}
        towns={towns}
        fit={fit}
        others={others}
        onViewChange={(v) => setView({ zoom: v.zoom, bounds: v.bounds })}
        onTownClick={({ slug, path }) => switchContext(contextHref(slug, path))}
        label="Map of the towns of New England"
      />
      {/* On a phone the panel leaves 4.5rem on the right for the map controls. */}
      <div className="absolute top-4 left-4 z-10 w-80 max-w-[calc(100vw-4.5rem)] rounded-2xl bg-white/95 p-4 shadow-xl">
        <h1 className="text-lg font-bold text-slate-900">Towns of New England</h1>
        <p className="mt-1 text-sm text-slate-700">Click a colored town to open it. Zoom in to see its harbor.</p>
        {failed && (
          <p role="alert" className="mt-2 text-sm text-red-700">
            Could not load the towns. Reload the page to try again.
          </p>
        )}
        <Link to="/towns" className="mt-3 inline-block text-sm font-medium text-sky-700 hover:underline">
          List of municipalities
        </Link>
      </div>
    </div>
  );
}
