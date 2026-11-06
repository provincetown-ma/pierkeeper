import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router";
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
import { OceanBar } from "./OceanBar";
import { balanceButton } from "../payments/balanceText";
import { authPageHref } from "../auth/safeNext";
import { ContextLink } from "../tenant/ContextLink";
import { currentBasePath } from "../tenant/context";

// ResidentBar is the sea-green top bar of the resident area. The links a person uses for
// themselves are on the left; the account menu is on the right. An admin also gets a
// "Manage harbor" button, which is the only door into the admin area from here.
export function ResidentBar() {
  const tenant = useTenant();
  const brand = useBrand();
  const { me, loading, logout } = useAuth();
  const { pathname, search } = useLocation();
  // The sign-in pages are only at the root. The doors are ContextLinks with ?next= set to this
  // page, so the visitor comes back here after sign-in, and neither move loads the page again.
  const here = currentBasePath() + pathname + search;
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
  // A balance and an inbox exist only for a member of this town. A signed-in person with no
  // membership here (one session for every town) has neither, and the server answers 401.
  const member = !!me && !!tenant && me.role !== "";
  const balance = useMyBalance(member);
  const inboxCount = useInboxCount("personal", member);
  const owed = balanceButton(balance.dueCents, balance.unbilledCents);

  const linkClass = (item: NavItem) =>
    `rounded-md px-3 py-1.5 text-sm font-medium ${
      isActive(item, pathname) ? "bg-white/10 text-white ring-1 ring-inset ring-white/30" : "text-sky-100 hover:bg-white/10 hover:text-white"
    }`;

  return (
    <OceanBar className="resident-bar">
      <nav aria-label="Main" className="relative flex h-14 items-center gap-2 px-4">
        <Link to="/" className="mr-2 min-w-0 truncate rounded-md text-sm font-bold text-white sm:text-base">
          {tenant?.name ?? "HarborMaster"}
        </Link>

        <div className="hidden lg:flex shrink-0 items-center gap-1">
          {links.map((l) => (
            <Link key={l.to} to={l.to} className={linkClass(l)} aria-current={isActive(l, pathname) ? "page" : undefined}>
              {l.label}
            </Link>
          ))}
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-2">
          {admin && (
            <Link
              to={admin.to}
              className="hidden lg:inline-flex items-center gap-2 rounded-md bg-sky-950/50 px-3 py-1.5 text-sm font-medium text-white ring-1 ring-inset ring-white/20 hover:bg-sky-950/70"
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
          <NotificationBell area="personal" enabled={!!me && !!tenant} dark />
          <div className="hidden lg:flex items-center gap-2">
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
                <ContextLink href={authPageHref("login", here)} className="rounded-md px-3 py-1.5 text-sm font-medium text-sky-100 hover:bg-white/10">Sign in</ContextLink>
                <ContextLink href={authPageHref("register", here)} className="rounded-md bg-white px-3 py-1.5 text-sm font-medium text-slate-900 hover:bg-sky-50">
                  Create account
                </ContextLink>
              </>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setMobileOpen((o) => !o)}
            aria-expanded={mobileOpen}
            aria-controls="resident-menu"
            aria-label={mobileOpen ? "Close menu" : "Open menu"}
            className="rounded-md p-2 text-sky-100 hover:bg-white/10 lg:hidden"
          >
            <MenuIcon open={mobileOpen} />
          </button>
        </div>
      </nav>

      {mobileOpen && (
        <nav aria-label="Mobile" className="relative border-t border-white/15 bg-sky-950/20 px-4 py-3 lg:hidden" id="resident-menu">
          <div className="flex flex-col gap-1">
            {links.map((l) => (
              <Link key={l.to} to={l.to} className={linkClass(l)} aria-current={isActive(l, pathname) ? "page" : undefined}>{l.label}</Link>
            ))}
            {me && tenant && ACCOUNT_LINKS.map((l) => (
              <Link key={l.to} to={l.to} className={`${linkClass(l)} inline-flex items-center gap-2`} aria-current={isActive(l, pathname) ? "page" : undefined}>
                {l.label}
                {l.badge === "inbox" && <CountBadge count={inboxCount} label="unread conversations" />}
              </Link>
            ))}
            {admin && (
              <Link to={admin.to} className="mt-2 inline-flex items-center gap-2 rounded-md bg-sky-950/50 px-3 py-2 text-sm font-medium text-white ring-1 ring-inset ring-white/20 hover:bg-sky-950/70">
                {admin.label}
                <CountBadge count={openCount} label="applications awaiting review" />
              </Link>
            )}
            {!loading && (me ? (
              <button type="button" onClick={() => void logout()} className="mt-2 rounded-md px-3 py-1.5 text-left text-sm text-sky-100 hover:bg-white/10">
                Sign out ({me.email})
              </button>
            ) : (
              <>
                <ContextLink href={authPageHref("login", here)} className="rounded-md px-3 py-1.5 text-sm font-medium text-sky-100 hover:bg-white/10">Sign in</ContextLink>
                <ContextLink href={authPageHref("register", here)} className="rounded-md bg-white px-3 py-1.5 text-sm font-medium text-slate-900 hover:bg-sky-50">Create account</ContextLink>
              </>
            ))}
          </div>
        </nav>
      )}
    </OceanBar>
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
  const { pathname, search } = useLocation();
  // The sign-in pages are only at the root. The doors are plain anchors with ?next= set to this
  // page, so the visitor comes back here after sign-in.
  const here = currentBasePath() + pathname + search;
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
        className="flex max-w-48 items-center gap-2 rounded-md px-2 py-1 text-sm font-medium text-sky-50 hover:bg-white/10 xl:max-w-[16rem]"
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
