import type { ReactNode } from "react";
import { Navigate, useLocation, type Location } from "react-router-dom";
import { useAuth } from "./AuthProvider";
import { getPurchaseToken } from "./purchaseToken";
import { can } from "./permissions";

function Loading() {
  return <div className="grid place-items-center py-24 text-slate-400">Loading…</div>;
}

// loginRedirect sends an unauthenticated visitor to /login while preserving where they were
// headed (?next=), so after signing in they land on the page the (e.g. email) link pointed at
// rather than the generic home.
function loginRedirect(location: Location) {
  const next = encodeURIComponent(location.pathname + location.search);
  return <Navigate to={`/login?next=${next}`} replace />;
}

// `allowPurchaseToken` also lets in a guest who holds a purchase token (a product bought online
// with only an email): the checkout return page, which they reach after a bank sign-in.
export function RequireAuth({ children, allowPurchaseToken = false }: { children: ReactNode; allowPurchaseToken?: boolean }) {
  const { me, loading } = useAuth();
  const location = useLocation();
  if (loading) return <Loading />;
  if (!me && !(allowPurchaseToken && getPurchaseToken())) return loginRedirect(location);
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

// RequirePermission lets in only an admin who holds `permission` here (the server checks too).
export function RequirePermission({ permission, children }: { permission: string; children: ReactNode }) {
  const { me, loading } = useAuth();
  const location = useLocation();
  if (loading) return <Loading />;
  if (!me) return loginRedirect(location);
  if (!can(me, permission)) return <Navigate to="/admin/permits?tab=queue" replace />;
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
