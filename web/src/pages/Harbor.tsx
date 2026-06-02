import { Link } from "react-router-dom";
import { useTenant } from "../tenant/TenantThemeProvider";
import { useAuth } from "../auth/AuthProvider";
import { useMapData } from "../map/useMapData";
import { MapView } from "../map/MapView";

// The tenant root: a full-bleed harbor map with an overlaid action menu. The map is
// public (visitors land here); the overlay adapts to auth state.
export default function Harbor() {
  const tenant = useTenant();
  const { me, loading, logout } = useAuth();
  const { data } = useMapData();
  const brand = tenant?.theme.primaryColor ?? "#0f172a";
  const title = tenant?.name ?? "Harbor Master";
  const isAdmin = me?.role === "admin" || me?.role === "super_admin";

  return (
    <div style={{ position: "absolute", inset: 0, overflow: "hidden" }}>
      {data ? <MapView data={data} brand={brand} /> : null}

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
            {isAdmin && (
              <Link to="/admin/harbor" className="block font-medium hover:underline" style={{ color: brand }}>
                Manage harbor
              </Link>
            )}
            {isAdmin && (
              <Link to="/admin/users" className="block hover:underline" style={{ color: brand }}>
                Manage admins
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
              disabled
              title="Coming soon"
              className="w-full rounded-lg px-3 py-2 text-white font-medium opacity-60 cursor-not-allowed"
              style={{ background: brand }}
            >
              Get a mooring (coming soon)
            </button>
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
