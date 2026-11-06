import { useEffect, type ReactNode } from "react";
import { Navigate, useLocation, type Location } from "react-router";
import { useAuth } from "./AuthProvider";
import { getPurchaseToken } from "./purchaseToken";
import { can } from "./permissions";
import { basePath } from "../tenant/base";

function Loading() {
  return <div className="grid place-items-center py-24 text-slate-400">Loading…</div>;
}

// loginRedirect sends a signed-out visitor to the root sign-in (/login is only at the root).
// It keeps the page they were going to in ?next=, so an email link still lands on its page.
// In a town, `next` carries the town, and the move is a document load: the sign-in page is
// outside the base path of this router.
function loginRedirect(location: Location) {
  const next = encodeURIComponent(basePath + location.pathname + location.search);
  if (basePath) return <LeaveForRootLogin href={`/login?next=${next}`} />;
  return <Navigate to={`/login?next=${next}`} replace />;
}

function LeaveForRootLogin({ href }: { href: string }) {
  useEffect(() => {
    window.location.assign(href);
  }, [href]);
  return <Loading />;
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
