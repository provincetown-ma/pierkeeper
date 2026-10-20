import { Link, useLocation } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider";
import { useTenant } from "../tenant/TenantThemeProvider";
import { can, PERMISSION_RECORD_SALES } from "../auth/permissions";
import { ADMIN_GROUPS, PLATFORM_GROUP, isActive, type NavItem } from "./navLinks";
import { useOpenCount } from "./useOpenCount";
import { useInboxCount } from "./useInboxCount";
import { CountBadge } from "./CountBadge";
import { MenuIcon } from "./ResidentBar";
import { NotificationBell } from "./NotificationBell";

// AdminBar is the dark top bar of the admin area. The dark color is the signal: a
// harbormaster always knows they are acting for the municipality, not for themselves.
// "Exit admin" goes back to the resident area.
export function AdminBar({ drawerOpen, onToggleDrawer }: { drawerOpen: boolean; onToggleDrawer: () => void }) {
  const tenant = useTenant();
  const { me, logout } = useAuth();
  return (
    <header className="relative z-30 bg-slate-900 text-white">
      <nav aria-label="Admin" className="flex h-14 items-center gap-3 px-4">
        <button
          type="button"
          onClick={onToggleDrawer}
          aria-expanded={drawerOpen}
          aria-label={drawerOpen ? "Close admin menu" : "Open admin menu"}
          className="rounded-md p-2 text-slate-300 hover:bg-slate-800 md:hidden"
        >
          <MenuIcon open={drawerOpen} />
        </button>
        <span className="truncate text-base font-bold">
          {tenant?.name ?? "HarborMaster"}
          <span className="ml-2 rounded bg-slate-700 px-1.5 py-0.5 text-xs font-semibold uppercase tracking-wide text-slate-200">
            {tenant ? "Admin" : "Platform"}
          </span>
        </span>
        <div className="ml-auto flex items-center gap-2 text-sm">
          {tenant && (
            <Link to="/admin/issue" className="hidden rounded-md bg-white px-3 py-1.5 font-medium text-slate-900 hover:bg-slate-100 sm:inline-block">
              + Issue a permit
            </Link>
          )}
          {tenant && can(me, PERMISSION_RECORD_SALES) && (
            <Link to="/admin/sell" className="hidden rounded-md bg-white px-3 py-1.5 font-medium text-slate-900 hover:bg-slate-100 sm:inline-block">
              + Sell
            </Link>
          )}
          <NotificationBell area="admin" enabled={!!tenant && !!me && (me.role === "admin" || me.isPlatformAdmin)} dark />
          {me && <span className="hidden truncate text-slate-400 lg:inline">{me.email}</span>}
          <Link to="/" className="rounded-md px-3 py-1.5 font-medium text-slate-100 hover:bg-slate-800">
            ← Exit admin
          </Link>
          <button type="button" onClick={() => void logout()} className="hidden rounded-md px-3 py-1.5 text-slate-300 hover:bg-slate-800 sm:block">
            Sign out
          </button>
        </div>
      </nav>
    </header>
  );
}

// AdminSidebar lists the admin pages by intent: Work (act on live records) and Setup
// (configure what drives them). A platform super-admin also gets Platform. On a phone
// it is a drawer, opened from the AdminBar.
export function AdminSidebar({ drawerOpen }: { drawerOpen: boolean }) {
  const tenant = useTenant();
  const { me } = useAuth();
  const { pathname } = useLocation();
  const isTenantAdmin = !!tenant && !!me && (me.role === "admin" || me.isPlatformAdmin);
  const openCount = useOpenCount(isTenantAdmin);
  const inboxCount = useInboxCount("admin", isTenantAdmin);

  // The municipality's pages need a municipality; the apex has only the platform pages.
  const groups = [...(tenant ? ADMIN_GROUPS : []), ...(me?.isPlatformAdmin ? [PLATFORM_GROUP] : [])]
    .map((g) => ({ ...g, links: g.links.filter((l) => !l.permission || can(me, l.permission)) }));

  const item = (l: NavItem) => {
    const active = isActive(l, pathname);
    return (
      <Link
        key={l.to}
        to={l.to}
        aria-current={active ? "page" : undefined}
        className={`flex items-center justify-between gap-2 rounded-md px-3 py-1.5 text-sm ${
          active ? "bg-slate-200 font-semibold text-slate-900" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
        }`}
      >
        {l.label}
        {l.badge === "open" && <CountBadge count={openCount} label="applications awaiting review" />}
        {l.badge === "inbox" && <CountBadge count={inboxCount} label="unread conversations" />}
      </Link>
    );
  };

  return (
    <aside
      aria-label="Admin pages"
      className={`${drawerOpen ? "block" : "hidden"} absolute inset-y-0 left-0 z-20 w-60 shrink-0 overflow-y-auto border-r border-slate-200 bg-white p-3 shadow-lg md:static md:block md:shadow-none`}
    >
      {groups.map((g) => (
        <div key={g.heading} className="mb-4">
          <div className="mb-1 px-3 text-[11px] font-semibold uppercase tracking-wide text-slate-400">{g.heading}</div>
          <div className="space-y-0.5">{g.links.map(item)}</div>
        </div>
      ))}
    </aside>
  );
}
