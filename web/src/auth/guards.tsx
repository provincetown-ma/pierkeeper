import type { ReactNode } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "./AuthProvider";

function Loading() {
  return <div className="min-h-screen grid place-items-center text-slate-400">Loading…</div>;
}

export function RequireAuth({ children }: { children: ReactNode }) {
  const { me, loading } = useAuth();
  if (loading) return <Loading />;
  if (!me) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

export function RequireAdmin({ children }: { children: ReactNode }) {
  const { me, loading } = useAuth();
  if (loading) return <Loading />;
  if (!me) return <Navigate to="/login" replace />;
  // Unified identity: a tenant admin at this host, OR a platform super-admin (any host).
  if (me.role !== "admin" && !me.isPlatformAdmin) return <Navigate to="/" replace />;
  return <>{children}</>;
}

export function RequireSuperAdmin({ children }: { children: ReactNode }) {
  const { me, loading } = useAuth();
  if (loading) return <Loading />;
  if (!me) return <Navigate to="/login" replace />;
  // The super-admin capability is the global is_platform_admin flag (role is "" at the apex).
  if (!me.isPlatformAdmin) return <Navigate to="/" replace />;
  return <>{children}</>;
}
