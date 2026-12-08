import { useEffect, useState } from "react";
import { useLocation } from "react-router";
import type { InventoryRoot } from "@harbor/core";
import { api } from "../auth/csrf";
import { Link } from "react-router";
import { useAuth } from "../auth/AuthProvider";
import { useTenant } from "../tenant/TenantThemeProvider";
import { can, isTownAdmin, PERMISSION_RECORD_SALES } from "../auth/permissions";
import { ADMIN_GROUPS, COMPLIANCE_GROUP, PLATFORM_GROUP, TRACKER_GROUP, inventoryMenuKey, type NavItem } from "./navLinks";
import { useOpenCount } from "./useOpenCount";
import { useInboxCount } from "./useInboxCount";
import { AdminMenu } from "./AdminMenu";
import { MenuIcon } from "./ResidentBar";
import { NotificationBell } from "./NotificationBell";
import { OceanBar } from "./OceanBar";

// The ocean blue bar identifies the municipality's admin area.
// "Exit admin" goes back to the resident area. In the platform console (no town) that is the
// list of municipalities at /towns, where a super-admin can choose a town to enter.
export function AdminBar({ drawerOpen, onToggleDrawer }: { drawerOpen: boolean; onToggleDrawer: () => void }) {
  const tenant = useTenant();
  const { me, logout } = useAuth();
  return (
    <OceanBar className="admin-bar">
      <nav aria-label="Admin" className="relative flex h-14 items-center gap-3 px-4">
        <button
          type="button"
          onClick={onToggleDrawer}
          aria-expanded={drawerOpen}
          aria-label={drawerOpen ? "Close admin menu" : "Open admin menu"}
          className="shrink-0 rounded-md p-2 text-sky-100 hover:bg-white/10 md:hidden"
        >
          <MenuIcon open={drawerOpen} />
        </button>
        <div className="flex min-w-0 flex-col items-start gap-0.5 sm:flex-row sm:items-center sm:gap-2">
          <span className="max-w-full truncate text-sm font-bold sm:text-base">{tenant?.name ?? "PierKeeper"}</span>
          <span className="shrink-0 rounded-sm bg-white/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase leading-none tracking-wide text-sky-100 ring-1 ring-inset ring-white/15 sm:text-xs sm:leading-normal">
            {tenant ? "Management Panel" : "Platform"}
          </span>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2 text-sm">
          {tenant && (
            <Link to="/console/issue" className="hidden rounded-md bg-white px-3 py-1.5 font-medium text-slate-900 hover:bg-slate-100 sm:inline-block">
              + Issue a permit
            </Link>
          )}
          {tenant && can(me, PERMISSION_RECORD_SALES) && (
            <Link to="/console/sell" className="hidden rounded-md bg-white px-3 py-1.5 font-medium text-slate-900 hover:bg-slate-100 sm:inline-block">
              + Sell a Product
            </Link>
          )}
          <NotificationBell area="admin" enabled={!!tenant && isTownAdmin(me)} dark />
          {me && <span className="hidden max-w-40 truncate text-sky-100 lg:block">{me.email}</span>}
          <Link to={tenant ? "/" : "/towns"} className="rounded-md px-3 py-1.5 font-medium text-sky-50 hover:bg-white/10">
            ← Exit admin
          </Link>
          <button type="button" onClick={() => void logout()} className="hidden rounded-md px-3 py-1.5 text-sky-100 hover:bg-white/10 sm:block">
            Sign out
          </button>
        </div>
      </nav>
    </OceanBar>
  );
}

// AdminSidebar groups operations, records and configuration. Platform and Compliance show only at the root, never in a town menu. On a phone
// it is a drawer, opened from the AdminBar.
export function AdminSidebar({ drawerOpen }: { drawerOpen: boolean }) {
  const tenant = useTenant();
  const { me } = useAuth();
  const isTenantAdmin = !!tenant && isTownAdmin(me);
  const openCount = useOpenCount(isTenantAdmin);
  const inboxCount = useInboxCount("admin", isTenantAdmin);

  const { pathname } = useLocation();
  const [roots, setRoots] = useState<InventoryRoot[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  useEffect(() => {
    if (!isTenantAdmin) return;
    let live = true;
    let generation = 0;
    const load = async () => {
      const request = ++generation;
      try {
        const { data, response } = await api.GET("/admin/inventory");
        if (!live || generation !== request) return;
        setLoadError(!response.ok);
        if (response.ok) { setRoots(data ?? []); setLoaded(true); }
      } catch { if (live && generation === request) setLoadError(true); }
    };
    void load();
    window.addEventListener("inventory-updated", load);
    window.addEventListener("focus", load);
    return () => {
      live = false;
      window.removeEventListener("inventory-updated", load);
      window.removeEventListener("focus", load);
    };
  }, [isTenantAdmin, tenant?.slug, pathname]);

  // Authority groups need a municipality; Platform, Compliance, and Tracker show for Superusers everywhere.
  const groups = [...(tenant ? ADMIN_GROUPS.map((group) => ({ ...group,
    links: group.heading === "Manifest" ? [...roots.map((root): NavItem => ({
      to: `/console/inventory-records/${root.id}`, label: root.name, menuKey: inventoryMenuKey(tenant.slug, root.id),
    })), ...group.links] : group.links,
  })) : []), ...(me?.isPlatformAdmin ? [PLATFORM_GROUP, COMPLIANCE_GROUP, TRACKER_GROUP] : [])]
    .map((g) => ({ ...g, links: g.links.filter((l) => !l.permission || can(me, l.permission)) }));

  return (
    <aside
      aria-label="Admin pages"
      className={`${drawerOpen ? "flex" : "hidden"} absolute inset-y-0 left-0 z-20 w-60 h-[calc(100dvh-var(--env-banner-h,0px)-3.5rem)] shrink-0 overflow-hidden flex-col border-r border-slate-200 bg-white p-3 shadow-lg md:static md:flex md:shadow-none`}
    >
      {/* Only once the signed-in person is known: the links depend on their permissions, and
          the key remounts the menu for another person. Rendering it before /auth/me answered
          meant the key changed from empty to the id, and an arrangement in progress was lost. */}
      {loadError && <p role="alert" className="mb-2 text-xs text-red-700">Could not refresh the location links. Open Permits or reload to try again.</p>}
      {me && <div className="min-h-0 flex-1"><AdminMenu key={`${me.id}:${tenant?.slug ?? "platform"}`} groups={groups} openCount={openCount} inboxCount={inboxCount}
        municipality={loaded ? tenant?.slug : undefined} loading={isTenantAdmin && (!loaded || loadError)} /></div>}
    </aside>
  );
}
