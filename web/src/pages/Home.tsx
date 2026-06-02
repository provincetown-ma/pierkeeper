import { Link } from "react-router-dom";
import { useTenant } from "../tenant/TenantThemeProvider";
import { useAuth } from "../auth/AuthProvider";

export default function Home() {
  const tenant = useTenant();
  const { me, loading, logout } = useAuth();
  const brand = tenant?.theme.primaryColor ?? "#0f172a";
  const title = tenant?.name ?? "Harbor Master";

  return (
    <main className="min-h-screen grid place-items-center" style={{ background: brand }}>
      <div className="bg-white/95 rounded-2xl px-10 py-8 text-center shadow-xl w-full max-w-md">
        <h1 className="text-3xl font-bold" style={{ color: brand }}>{title}</h1>

        {loading ? (
          <p className="text-slate-400 mt-4">Loading…</p>
        ) : me ? (
          <div className="mt-6">
            <p className="text-slate-600">
              Signed in as <span className="font-medium">{me.email}</span>
              <span className="text-slate-400"> ({me.role})</span>
            </p>
            {!me.emailVerified && me.realm === "tenant" && (
              <p className="text-amber-600 text-sm mt-2">Your email isn't verified yet.</p>
            )}
            <div className="mt-5 flex flex-col gap-2 items-center">
              {(me.role === "admin" || me.role === "super_admin") && (
                <Link to="/admin/users" className="text-sm hover:underline" style={{ color: brand }}>
                  Manage admins
                </Link>
              )}
              <button onClick={() => void logout()} className="text-sm text-slate-500 hover:underline">
                Sign out
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-6 flex flex-col gap-2 items-center">
            <p className="text-slate-500">Welcome to your harbor.</p>
            <div className="flex gap-3 mt-2">
              <Link to="/login" className="rounded-lg px-4 py-2 text-white text-sm" style={{ background: brand }}>
                Sign in
              </Link>
              <Link to="/register" className="rounded-lg px-4 py-2 text-sm border" style={{ color: brand, borderColor: brand }}>
                Create account
              </Link>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
