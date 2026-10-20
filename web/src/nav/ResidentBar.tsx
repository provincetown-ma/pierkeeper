import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider";
import { useTenant } from "../tenant/TenantThemeProvider";
import { useBrand } from "../auth/ui";
import { ACCOUNT_LINKS, RESIDENT_LINKS, RESIDENT_SIGNED_IN_LINKS, isActive, type NavItem } from "./navLinks";
import { useOpenCount } from "./useOpenCount";
import { CountBadge } from "./CountBadge";
import { PersonAvatar, personPhotoUrl } from "../people/PersonAvatar";
import { NotificationBell } from "./NotificationBell";
import { useMyBalance } from "./useMyBalance";
import { useInboxCount } from "./useInboxCount";
import { balanceButton } from "../payments/balanceText";

// ResidentBar is the white top bar of the resident area. The links a person uses for
// themselves are on the left; the account menu is on the right. An admin also gets a
// "Manage harbor" button, which is the only door into the admin area from here.
export function ResidentBar() {
  const tenant = useTenant();
  const brand = useBrand();
  const { me, loading, logout } = useAuth();
  const { pathname } = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  useEffect(() => setMobileOpen(false), [pathname]);

  // The account pages and the map need a municipality; the apex has only the chooser.
  const links: NavItem[] = tenant ? [...RESIDENT_LINKS, ...(me ? RESIDENT_SIGNED_IN_LINKS : [])] : [];
  const isTenantAdmin = !!tenant && !!me && (me.role === "admin" || me.isPlatformAdmin);
  const admin = isTenantAdmin
    ? { to: "/admin/permits?tab=queue", label: "Manage harbor" }
    : !tenant && me?.isPlatformAdmin
      ? { to: "/admin/municipalities", label: "Platform admin" }
      : null;
  const openCount = useOpenCount(isTenantAdmin);
  const balance = useMyBalance(!!me && !!tenant);
  const inboxCount = useInboxCount("personal", !!me && !!tenant);
  const owed = balanceButton(balance.dueCents, balance.unbilledCents);

  const linkClass = (item: NavItem) =>
    `rounded-md px-3 py-1.5 text-sm font-medium ${
      isActive(item, pathname) ? "bg-slate-100 text-slate-900" : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
    }`;

  return (
    <header className="relative z-30 border-b border-slate-200 bg-white">
      <nav aria-label="Main" className="flex h-14 items-center gap-2 px-4">
        <Link to="/" className="mr-2 truncate text-base font-bold" style={{ color: brand }}>
          {tenant?.name ?? "HarborMaster"}
        </Link>

        <div className="hidden md:flex items-center gap-1">
          {links.map((l) => (
            <Link key={l.to} to={l.to} className={linkClass(l)} aria-current={isActive(l, pathname) ? "page" : undefined}>
              {l.label}
            </Link>
          ))}
        </div>

        <div className="ml-auto flex items-center gap-2">
          {admin && (
            <Link
              to={admin.to}
              className="hidden md:inline-flex items-center gap-2 rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700"
            >
              {admin.label}
              <CountBadge count={openCount} label="applications awaiting review" />
            </Link>
          )}
          {/* What the person owes here, at every width: one click to the Payments page. */}
          {owed && (
            <Link
              to="/account/payments"
              aria-label={owed.label}
              aria-current={pathname === "/account/payments" ? "page" : undefined}
              className={`inline-flex items-center whitespace-nowrap rounded-full px-3 py-1 text-sm font-semibold tabular-nums ${
                owed.due
                  ? "bg-amber-100 text-amber-900 ring-1 ring-amber-300 hover:bg-amber-200"
                  : "bg-slate-100 text-slate-700 hover:bg-slate-200"
              }`}
            >
              {owed.text}
            </Link>
          )}
          {/* One bell for every width: the person's own action items. */}
          <NotificationBell area="personal" enabled={!!me && !!tenant} />
          <div className="hidden md:flex items-center gap-2">
            {!loading && (me ? (
              <AccountMenu
                name={me.displayName || me.email}
                email={me.email}
                photoUrl={personPhotoUrl("personal", null, me.photoUpdatedAt)}
                brand={brand}
                links={tenant ? ACCOUNT_LINKS : []}
                inboxCount={inboxCount}
                onSignOut={() => void logout()}
              />
            ) : (
              <>
                <Link to="/login" className="rounded-md px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-50">Sign in</Link>
                <Link to="/register" className="rounded-md px-3 py-1.5 text-sm font-medium text-white" style={{ background: brand }}>
                  Create account
                </Link>
              </>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setMobileOpen((o) => !o)}
            aria-expanded={mobileOpen}
            aria-label={mobileOpen ? "Close menu" : "Open menu"}
            className="rounded-md p-2 text-slate-600 hover:bg-slate-100 md:hidden"
          >
            <MenuIcon open={mobileOpen} />
          </button>
        </div>
      </nav>

      {mobileOpen && (
        <div className="border-t border-slate-200 px-4 py-3 md:hidden">
          <div className="flex flex-col gap-1">
            {links.map((l) => (
              <Link key={l.to} to={l.to} className={linkClass(l)}>{l.label}</Link>
            ))}
            {me && tenant && ACCOUNT_LINKS.map((l) => (
              <Link key={l.to} to={l.to} className={`${linkClass(l)} inline-flex items-center gap-2`}>
                {l.label}
                {l.badge === "inbox" && <CountBadge count={inboxCount} label="unread conversations" />}
              </Link>
            ))}
            {admin && (
              <Link to={admin.to} className="mt-2 inline-flex items-center gap-2 rounded-md bg-slate-900 px-3 py-2 text-sm font-medium text-white">
                {admin.label}
                <CountBadge count={openCount} label="applications awaiting review" />
              </Link>
            )}
            {!loading && (me ? (
              <button type="button" onClick={() => void logout()} className="mt-2 rounded-md px-3 py-1.5 text-left text-sm text-slate-500 hover:bg-slate-50">
                Sign out ({me.email})
              </button>
            ) : (
              <>
                <Link to="/login" className="rounded-md px-3 py-1.5 text-sm font-medium text-slate-600">Sign in</Link>
                <Link to="/register" className="rounded-md px-3 py-1.5 text-sm font-medium" style={{ color: brand }}>Create account</Link>
              </>
            ))}
          </div>
        </div>
      )}
    </header>
  );
}

// AccountMenu is the signed-in person's own menu: their account pages and Sign out.
function AccountMenu({ name, email, photoUrl, brand, links, inboxCount, onSignOut }: {
  name: string;
  email: string;
  photoUrl: string | null;
  brand: string;
  links: NavItem[];
  inboxCount: number;
  onSignOut: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="true"
        className="flex max-w-[16rem] items-center gap-2 rounded-md px-2 py-1 text-sm font-medium text-slate-700 hover:bg-slate-50"
      >
        <PersonAvatar name={name} photoUrl={photoUrl} brand={brand} size="sm" />
        <span className="truncate">{name}</span>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div className="absolute right-0 mt-1 w-56 rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
          <div className="truncate px-3 py-2 text-xs text-slate-400">{email}</div>
          {links.map((l) => (
            <Link key={l.to} to={l.to} className="flex items-center justify-between gap-2 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50">
              {l.label}
              {l.badge === "inbox" && <CountBadge count={inboxCount} label="unread conversations" />}
            </Link>
          ))}
          <button type="button" onClick={onSignOut} className="block w-full border-t border-slate-100 px-3 py-1.5 text-left text-sm text-slate-500 hover:bg-slate-50">
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}

export function MenuIcon({ open }: { open: boolean }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      {open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
    </svg>
  );
}
