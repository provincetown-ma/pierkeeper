import { Link } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider";
import { useTenant } from "../tenant/TenantThemeProvider";
import { can, PERMISSION_RECORD_SALES } from "../auth/permissions";
import { ADMIN_GROUPS, PLATFORM_GROUP } from "./navLinks";
import { useOpenCount } from "./useOpenCount";
import { useInboxCount } from "./useInboxCount";
import { AdminMenu } from "./AdminMenu";
import { MenuIcon } from "./ResidentBar";
import { NotificationBell } from "./NotificationBell";
import { OceanBar } from "./OceanBar";

// The ocean blue bar identifies the municipality's admin area.
// "Exit admin" goes back to the resident area.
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
          <span className="max-w-full truncate text-sm font-bold sm:text-base">{tenant?.name ?? "HarborMaster"}</span>
          <span className="shrink-0 rounded bg-white/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase leading-none tracking-wide text-sky-100 ring-1 ring-inset ring-white/15 sm:text-xs sm:leading-normal">
            {tenant ? "Management Panel" : "Platform"}
          </span>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2 text-sm">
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
          {me && <span className="hidden max-w-40 truncate text-sky-100 lg:block">{me.email}</span>}
          <Link to="/" className="rounded-md px-3 py-1.5 font-medium text-sky-50 hover:bg-white/10">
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

// AdminSidebar lists the admin pages by intent: Work (act on live records) and Setup
// (configure what drives them). A platform super-admin also gets Platform. On a phone
// it is a drawer, opened from the AdminBar.
export function AdminSidebar({ drawerOpen }: { drawerOpen: boolean }) {
  const tenant = useTenant();
  const { me } = useAuth();
  const isTenantAdmin = !!tenant && !!me && (me.role === "admin" || me.isPlatformAdmin);
  const openCount = useOpenCount(isTenantAdmin);
  const inboxCount = useInboxCount("admin", isTenantAdmin);

  // The municipality's pages need a municipality; the apex has only the platform pages.
  const groups = [...(tenant ? ADMIN_GROUPS : []), ...(me?.isPlatformAdmin ? [PLATFORM_GROUP] : [])]
    .map((g) => ({ ...g, links: g.links.filter((l) => !l.permission || can(me, l.permission)) }));

  return (
    <aside
      aria-label="Admin pages"
      className={`${drawerOpen ? "block" : "hidden"} absolute inset-y-0 left-0 z-20 w-60 h-[calc(100dvh-var(--env-banner-h,0px)-3.5rem)] shrink-0 overflow-hidden border-r border-slate-200 bg-white p-3 shadow-lg md:static md:block md:shadow-none`}
    >
      {/* Only once the signed-in person is known: the links depend on their permissions, and
          the key remounts the menu for another person. Rendering it before /auth/me answered
          meant the key changed from empty to the id, and an arrangement in progress was lost. */}
      {me && <AdminMenu key={me.id} groups={groups} openCount={openCount} inboxCount={inboxCount} />}
    </aside>
  );
}
