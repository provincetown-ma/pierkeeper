import { useCallback, useEffect, useMemo, useState } from "react";
import { usePageTitle } from "../usePageTitle";
import { Link } from "react-router-dom";
import { useTenant } from "../tenant/TenantThemeProvider";
import { useAuth } from "../auth/AuthProvider";
import { useFlash } from "../flash/FlashProvider";
import { useMapData } from "../map/useMapData";
import { MapView, type MapPick } from "../map/MapView";
import { MOORING_STATUS_COLORS, MOORING_STATUS_LABELS } from "../map/featureStyles";
import { api } from "../auth/csrf";
import { usePermitChoice } from "../permitform/usePermitChoice";
import { ApplyQuickForm } from "../permitform/ApplyQuickForm";
import { inventoryGroupFeatures } from "../inventory/mapLayer";

// The tenant root: the harbor map under the top bar (nav/AppLayout), with a side box that holds
// the apply form (the same quick form as /apply and the harbormaster's issue form). For a
// mooring, the harbor map itself is the picker: click a green mooring to claim it, or click the
// water to place a new one (the pin drags, and its swing circle turns green or red). The map is
// public (visitors land here). All navigation lives in the top bar.
export default function Harbor() {
  usePageTitle("Harbor map");
  const tenant = useTenant();
  const flash = useFlash();
  const { me, loading } = useAuth();
  const { data } = useMapData();
  const brand = tenant?.theme.primaryColor ?? "#0f172a";
  const title = tenant?.name ?? "Harbor Master";
  const c = usePermitChoice({ mode: "personal", loggedIn: !!me });
  // The "Available" layer: what residents can apply for, read once. The map waits for this read
  // (or its failure) and for the sign-in check, because the layer panel is built when the map
  // loads and an admin sees the layer off at first.
  const [inventoryGroups, setInventoryGroups] = useState<GeoJSON.FeatureCollection | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    api
      .GET("/inventory/available", {})
      .then(({ data: list }) => live && setInventoryGroups(list ? inventoryGroupFeatures(list) : null))
      .catch(() => live && setInventoryGroups(null));
    return () => {
      live = false;
    };
  }, []);
  const mapData = useMemo(
    () => (data && inventoryGroups ? { ...data, inventoryGroups } : data),
    [data, inventoryGroups],
  );
  const admin = me?.role === "admin" || me?.isPlatformAdmin === true;
  // The side box can be minimized to free up the map — handy on small screens.
  const [collapsed, setCollapsed] = useState(false);

  // Live depth-on-hover probe: server-authoritative depth-below-MLLW at a point (meters), or
  // null off-coverage. Always passed; MapView only shows the readout when a survey exists. A
  // network failure on this best-effort, per-mousemove probe collapses to null ("No depth data")
  // rather than an unhandled rejection.
  const depthProbe = useCallback(async (lng: number, lat: number): Promise<number | null> => {
    try {
      const { data: res } = await api.GET("/map/depth-at", { params: { query: { lng, lat } } });
      return res?.depthM ?? null;
    } catch {
      return null;
    }
  }, []);

  // The map places a mooring only while a mooring permit is chosen in the form.
  const placing = c.type?.spatialMode === "mooring";
  function onPick(p: MapPick) {
    if (p.kind === "mooring") {
      const m = c.moorings.find((x) => x.id === p.mooringId);
      if (!m?.available) {
        flash.info("That mooring is taken. Choose a green one, or click the water to place a new one.");
        return;
      }
      c.setMooringMode("existing");
      c.setMooringId(p.mooringId);
      return;
    }
    c.setMooringMode("new");
    void c.placeNew(p.lng, p.lat);
  }

  return (
    <div style={{ position: "absolute", inset: 0, overflow: "hidden" }}>
      {mapData && inventoryGroups !== undefined && !loading ? (
        <MapView
          data={mapData}
          brand={brand}
          admin={admin}
          onPick={placing ? onPick : undefined}
          candidate={
            placing && c.mooringMode === "new" && c.newPoint
              ? { lng: c.newPoint.lng, lat: c.newPoint.lat, radiusM: c.radiusM ?? undefined, valid: c.placement?.valid }
              : null
          }
          onCandidateMove={(lng, lat) => void c.placeNew(lng, lat)}
          depthProbe={depthProbe}
        />
      ) : null}

      {/* The apply box (minimizable). It scrolls on its own, so a long form never hides the map. */}
      <div className="absolute top-4 left-4 bottom-4 md:bottom-44 z-10 flex w-96 max-w-[calc(100vw-2rem)] flex-col pointer-events-none">
      <div className="pointer-events-auto flex max-h-full flex-col rounded-2xl bg-white/95 shadow-xl">
      <div className="p-5 pb-3">
        <div className="flex items-center gap-2">
          <h1 className="flex-1 min-w-0 truncate text-xl font-bold" style={{ color: brand }}>{title}</h1>
          <button
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? "Expand menu" : "Minimize menu"}
            aria-expanded={!collapsed}
            className="shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
              strokeLinecap="round" strokeLinejoin="round"
              className={`transition-transform ${collapsed ? "" : "rotate-180"}`} aria-hidden="true">
              <path d="M6 9l6 6 6-6" />
            </svg>
          </button>
        </div>

      </div>
        {!collapsed && (
          <div className="min-h-0 overflow-y-auto px-5 pb-5 text-sm">
            {loading ? (
              <p className="text-slate-400">Loading…</p>
            ) : (
              <>
                <p className="mb-3 text-slate-500">Apply for a mooring or another permit in {title}.</p>
                <ApplyQuickForm key={me?.email ?? "anon"} c={c} brand={brand} loggedIn={!!me} authReady={!loading} compact hostMap />
                {!me && !c.type && (
                  <p className="mt-3 text-slate-500">
                    <Link to="/login" className="hover:underline" style={{ color: brand }}>Sign in</Link> to see your permits and boats.
                  </p>
                )}
              </>
            )}
          </div>
        )}
      </div>
      </div>

      {/* Legend — mooring status key (colors live once in featureStyles) + restricted areas.
          "Expired – reserved" is public (a held spot in its renewal grace); the fully-hidden
          expired/removed/derelict statuses live behind the admin "Show expired & derelict" toggle. */}
      <div className="hidden md:block absolute bottom-6 left-4 z-10 rounded-xl bg-white/90 shadow px-4 py-3 text-xs text-slate-600 space-y-1">
        {(["available", "applied_for", "assigned", "inactive", "expired_reserved"] as const).map((s) => (
          <div key={s}>
            <span className="inline-block w-3 h-3 rounded-full align-middle mr-2" style={{ background: MOORING_STATUS_COLORS[s] }} />
            {MOORING_STATUS_LABELS[s]}
          </div>
        ))}
        <div><span className="inline-block w-3 h-3 align-middle mr-2" style={{ background: "#dc2626", opacity: 0.4 }} />Restricted area</div>
      </div>
    </div>
  );
}
