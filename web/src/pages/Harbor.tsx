import { useEffect, useState } from "react";
import { usePageTitle } from "../usePageTitle";
import { Link, useLocation } from "react-router-dom";
import { useTenant } from "../tenant/TenantThemeProvider";
import { useAuth } from "../auth/AuthProvider";
import { useMapData } from "../map/useMapData";
import { MapView, type MapPick } from "../map/MapView";
import { ApplyPanel } from "../map/ApplyPanel";
import { api } from "../auth/csrf";

// The tenant root: a full-bleed harbor map with an overlaid action menu. The map is
// public (visitors land here); the overlay adapts to auth state.
export default function Harbor() {
  usePageTitle("Harbor map");
  const tenant = useTenant();
  const { me, loading, logout } = useAuth();
  const { data } = useMapData();
  const brand = tenant?.theme.primaryColor ?? "#0f172a";
  const title = tenant?.name ?? "Harbor Master";
  const isAdmin = me?.role === "admin" || me?.role === "super_admin";

  const location = useLocation();
  // The Apply page hands the built-in Mooring type off here via navigation state.
  const [applyMode, setApplyMode] = useState(() => (location.state as { apply?: boolean } | null)?.apply === true);
  const [pick, setPick] = useState<(MapPick & { valid?: boolean; reasons?: string[] }) | null>(null);
  const [openCount, setOpenCount] = useState(0);

  useEffect(() => {
    if (!isAdmin) return;
    void api.GET("/admin/applications/open-count").then(({ data }) => setOpenCount((data as { count: number })?.count ?? 0));
  }, [isAdmin]);

  async function onPick(p: MapPick) {
    if (p.kind === "mooring") {
      setPick(p);
      return;
    }
    // point: preview validity against the server (placeable iff inside a mooring field)
    setPick({ ...p });
    const { data: res } = await api.POST("/moorings/validate", {
      body: { point: { type: "Point", coordinates: [p.lng, p.lat] } } as never,
    });
    setPick({ ...p, valid: res?.valid, reasons: res?.reasons });
  }

  return (
    <div style={{ position: "absolute", inset: 0, overflow: "hidden" }}>
      {data ? <MapView data={data} brand={brand} onPick={applyMode ? onPick : undefined} /> : null}

      {applyMode && pick && <ApplyPanel pick={pick} brand={brand} onClose={() => { setPick(null); setApplyMode(false); }} />}
      {applyMode && !pick && (
        <div className="absolute top-4 right-4 z-20 rounded-xl bg-white/95 shadow px-4 py-3 text-sm text-slate-600">
          Click inside a green mooring field for a new spot, or a mooring to claim it.
          <button onClick={() => setApplyMode(false)} className="ml-3 text-slate-400 hover:text-slate-600">cancel</button>
        </div>
      )}

      {/* Action overlay */}
      <div className="absolute top-4 left-4 z-10 w-72 max-w-[85vw] rounded-2xl bg-white/95 shadow-xl p-5">
        <h1 className="text-xl font-bold" style={{ color: brand }}>{title}</h1>

        {loading ? (
          <p className="text-slate-400 text-sm mt-3">Loading…</p>
        ) : me ? (
          <div className="mt-3 space-y-2 text-sm">
            <p className="text-slate-600">
              Signed in as <span className="font-medium">{me.email}</span>
            </p>
            <button onClick={() => setApplyMode(true)} className="w-full rounded-lg px-3 py-2 text-white font-medium" style={{ background: brand }}>
              Get a mooring
            </button>
            <Link to="/apply" className="block hover:underline" style={{ color: brand }}>Apply for a permit</Link>
            <Link to="/applications" className="block hover:underline" style={{ color: brand }}>My applications</Link>
            <Link to="/account/vessels" className="block hover:underline" style={{ color: brand }}>My vessels</Link>
            {isAdmin && (
              <Link to="/admin/applications" className="flex items-center gap-2 font-medium hover:underline" style={{ color: brand }}>
                Review applications
                {openCount > 0 && (
                  <span className="inline-flex items-center justify-center rounded-full bg-red-600 text-white text-xs font-bold min-w-[1.25rem] h-5 px-1.5">{openCount}</span>
                )}
              </Link>
            )}
            {isAdmin && (
              <Link to="/admin/harbor" className="block font-medium hover:underline" style={{ color: brand }}>
                Manage harbor
              </Link>
            )}
            {isAdmin && (
              <Link to="/admin/users" className="block hover:underline" style={{ color: brand }}>
                Users
              </Link>
            )}
            {isAdmin && (
              <Link to="/admin/permit-types" className="block hover:underline" style={{ color: brand }}>
                Permit types
              </Link>
            )}
            {isAdmin && (
              <Link to="/admin/vessel-types" className="block hover:underline" style={{ color: brand }}>
                Vessel types
              </Link>
            )}
            {isAdmin && (
              <Link to="/admin/vessels" className="block hover:underline" style={{ color: brand }}>
                All vessels
              </Link>
            )}
            {isAdmin && (
              <Link to="/admin/applications#payments" className="block hover:underline" style={{ color: brand }}>
                Payments
              </Link>
            )}
            <button onClick={() => void logout()} className="text-slate-500 hover:underline">
              Sign out
            </button>
          </div>
        ) : (
          <div className="mt-3 space-y-3 text-sm">
            <p className="text-slate-500">Find and reserve a mooring in {title}.</p>
            <button
              onClick={() => setApplyMode(true)}
              className="w-full rounded-lg px-3 py-2 text-white font-medium"
              style={{ background: brand }}
            >
              Get a mooring
            </button>
            <Link to="/apply" className="block hover:underline" style={{ color: brand }}>Apply for a permit</Link>
            <div className="flex gap-3">
              <Link to="/login" className="hover:underline" style={{ color: brand }}>Sign in</Link>
              <Link to="/register" className="hover:underline" style={{ color: brand }}>Create account</Link>
            </div>
          </div>
        )}
      </div>

      {/* Legend */}
      <div className="absolute bottom-6 left-4 z-10 rounded-xl bg-white/90 shadow px-4 py-3 text-xs text-slate-600 space-y-1">
        <div><span className="inline-block w-3 h-3 rounded-full align-middle mr-2" style={{ background: brand }} />Occupied mooring</div>
        <div><span className="inline-block w-3 h-3 rounded-full border-2 align-middle mr-2" style={{ borderColor: brand, background: "#fff" }} />Available mooring</div>
        <div><span className="inline-block w-3 h-3 align-middle mr-2" style={{ background: "#dc2626", opacity: 0.4 }} />Restricted area</div>
      </div>
    </div>
  );
}
