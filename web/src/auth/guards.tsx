import type { ReactNode } from "react";
import { Navigate, useLocation, type Location } from "react-router-dom";
import { useAuth } from "./AuthProvider";

function Loading() {
  return <div className="min-h-screen grid place-items-center text-slate-400">Loading…</div>;
}

// loginRedirect sends an unauthenticated visitor to /login while preserving where they were
// headed (?next=), so after signing in they land on the page the (e.g. email) link pointed at
// rather than the generic home.
function loginRedirect(location: Location) {
  const next = encodeURIComponent(location.pathname + location.search);
  return <Navigate to={`/login?next=${next}`} replace />;
}

export function RequireAuth({ children }: { children: ReactNode }) {
  const { me, loading } = useAuth();
  const location = useLocation();
  if (loading) return <Loading />;
  if (!me) return loginRedirect(location);
  return <>{children}</>;
}

export function RequireAdmin({ children }: { children: ReactNode }) {
  const { me, loading } = useAuth();
  const location = useLocation();
  if (loading) return <Loading />;
  if (!me) return loginRedirect(location);
  // Unified identity: a tenant admin at this host, OR a platform super-admin (any host).
  if (me.role !== "admin" && !me.isPlatformAdmin) return <Navigate to="/" replace />;
  return <>{children}</>;
}

export function RequireSuperAdmin({ children }: { children: ReactNode }) {
  const { me, loading } = useAuth();
  const location = useLocation();
  if (loading) return <Loading />;
  if (!me) return loginRedirect(location);
  // The super-admin capability is the global is_platform_admin flag (role is "" at the apex).
  if (!me.isPlatformAdmin) return <Navigate to="/" replace />;
  return <>{children}</>;
}
