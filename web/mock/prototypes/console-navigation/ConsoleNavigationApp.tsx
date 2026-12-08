import { useEffect, useState, type ReactNode } from "react";
import { Link, MemoryRouter, Navigate, Route, Routes, useLocation, useNavigate } from "react-router";
import { AuthProvider, useAuth } from "../../../src/auth/AuthProvider";
import { FlashProvider } from "../../../src/flash/FlashProvider";
import { AdminSectionHeading } from "../../../src/nav/AdminSection";
import type { AdminSection } from "../../../src/nav/navLinks";
import { CountBadge } from "../../../src/nav/CountBadge";
import { TenantThemeProvider, useTenant } from "../../../src/tenant/TenantThemeProvider";
import { ContextSlugCtx } from "../../../src/tenant/context";
import { ChartBackdrop } from "../../../src/tideline/ChartBackdrop";
import { TIDELINE_COLORS } from "../../../src/tideline/tokens";
import LogbookPage from "../../../src/activity/LogbookPage";
import ComplianceOverview from "../../../src/compliance/ComplianceOverview";
import PlatformPeople from "../../../src/compliance/PlatformPeople";
import AdminConsole from "../../../src/pages/AdminConsole";
import AdminUsers from "../../../src/pages/AdminUsers";
import Municipalities from "../../../src/pages/Municipalities";
import TrackerList from "../../../src/tracker/TrackerList";
import { AUTHORITIES, ROLE_INFO, mockStore, type AuthorityMeta, type MockRole } from "../../store";

type MockView = "console" | "town-chart" | "region-chart";

type SidebarItem = {
  to: string;
  label: string;
  badge?: number;
  requiresAuthority?: boolean;
};

type SidebarGroup = {
  heading: AdminSection;
  divider?: boolean;
  items: SidebarItem[];
};

function useMockStoreState() {
  const [role, setRole] = useState<MockRole>(() => mockStore.getRole());
  const [activeSlug, setActiveSlug] = useState<string | null>(() => mockStore.getActiveSlug());
  const [, setTick] = useState(0);

  useEffect(() => {
    return mockStore.subscribe(() => {
      setRole(mockStore.getRole());
      setActiveSlug(mockStore.getActiveSlug());
      setTick((n) => n + 1);
    });
  }, []);

  return { role, activeSlug };
}

function BellIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

function MenuIcon({ open }: { open: boolean }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      {open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
    </svg>
  );
}

function ChartScene({
  isRegion,
  authority,
  onSelectAuthority,
}: {
  isRegion: boolean;
  authority: AuthorityMeta;
  onSelectAuthority: (slug: string) => void;
}) {
  return (
    <div className="pointer-events-none fixed inset-0 overflow-hidden" style={{ backgroundColor: TIDELINE_COLORS.deep }}>
      <ChartBackdrop />
      {isRegion ? (
        <svg viewBox="0 0 1000 600" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 h-full w-full" aria-hidden="true">
          {AUTHORITIES.map((a) => (
            <g key={a.slug} transform={`translate(${a.coords.x}, ${a.coords.y})`}>
              <circle r="14" fill={TIDELINE_COLORS.abyss} opacity="0.14" />
              <circle r="7" fill={TIDELINE_COLORS.abyss} stroke={TIDELINE_COLORS.paper} strokeWidth="2.5" />
              <text x="14" y="5" fontSize="13" fontWeight="600" fill={TIDELINE_COLORS.abyss}>
                {a.name.replace(" Harbor", "")}
              </text>
            </g>
          ))}
        </svg>
      ) : (
        <svg viewBox="0 0 1000 600" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 h-full w-full" aria-hidden="true">
          <rect
            x="255"
            y="215"
            width="490"
            height="230"
            rx="32"
            fill="rgba(210, 228, 235, 0.28)"
            stroke={TIDELINE_COLORS.slate}
            strokeWidth="1.5"
            strokeDasharray="7 5"
          />
          <text x="278" y="242" fontSize="13" fontWeight="600" fill={TIDELINE_COLORS.slate}>
            {authority.field}
          </text>
          <g fill={TIDELINE_COLORS.abyss}>
            <circle cx="320" cy="295" r="5" />
            <circle cx="385" cy="282" r="5" />
            <circle cx="445" cy="306" r="5" />
            <circle cx="560" cy="290" r="5" />
            <circle cx="630" cy="312" r="5" />
            <circle cx="690" cy="292" r="5" />
            <circle cx="350" cy="365" r="5" />
            <circle cx="420" cy="382" r="5" />
            <circle cx="535" cy="388" r="5" />
            <circle cx="660" cy="378" r="5" />
          </g>
          <g fill={TIDELINE_COLORS.paper} stroke="#15803d" strokeWidth="2.4">
            <circle cx="495" cy="298" r="6.5" />
            <circle cx="475" cy="370" r="6.5" />
            <circle cx="595" cy="395" r="6.5" />
          </g>
          <g transform="translate(602, 274)">
            <circle r="15" fill={TIDELINE_COLORS.magenta} opacity="0.18" />
            <circle r="7" fill={TIDELINE_COLORS.magenta} stroke={TIDELINE_COLORS.paper} strokeWidth="2" />
          </g>
        </svg>
      )}
      {/* Keep interactive region pins hidden here when Console is open; rendered in ChartOverlay */}
      <span className="sr-only" data-active-slug={authority.slug} data-select={Boolean(onSelectAuthority)} />
    </div>
  );
}

function ChartOverlay({
  isRegion,
  authority,
  role,
  onSelectAuthority,
  onReturnToRegion,
  onOpenConsole,
}: {
  isRegion: boolean;
  authority: AuthorityMeta;
  role: MockRole;
  onSelectAuthority: (slug: string) => void;
  onReturnToRegion: () => void;
  onOpenConsole: (origin: "town" | "region") => void;
}) {
  const { me } = useAuth();
  const [accountOpen, setAccountOpen] = useState(false);
  const signedIn = role !== "visitor" && !!me;
  const canManage = isRegion ? role === "super" : mockStore.hasAuthorityAccess(authority.slug);

  return (
    <div className="relative z-10 flex min-h-screen flex-col justify-between pb-16">
      {/* Depth 1 floating clear-glass header pills */}
      <div className="pointer-events-none flex flex-wrap items-center justify-between gap-2 p-4 sm:p-5">
        <div className="tideline-glass-place pointer-events-auto flex flex-wrap items-center gap-1 rounded-full px-2.5 py-1 text-xs sm:text-sm">
          <button
            type="button"
            onClick={onReturnToRegion}
            className="rounded-full px-2.5 py-1 font-bold text-tideline-abyss hover:bg-black/5"
          >
            {isRegion ? "PierKeeper" : authority.name.replace(" Harbor", "")}
          </button>
          {!isRegion ? (
            <>
              <span className="text-tideline-line" aria-hidden="true">|</span>
              <span className="rounded-full bg-black/8 px-2.5 py-1 font-medium text-tideline-abyss">Map</span>
              <span className="rounded-full px-2.5 py-1 text-tideline-slate">Available</span>
              <span className="rounded-full px-2.5 py-1 text-tideline-slate">Apply</span>
              {signedIn && <span className="rounded-full px-2.5 py-1 text-tideline-slate">My permits</span>}
              <button
                type="button"
                onClick={onReturnToRegion}
                className="hidden rounded-full px-2.5 py-1 text-xs font-medium text-tideline-muted hover:bg-black/5 sm:inline-flex"
              >
                All towns
              </button>
            </>
          ) : (
            <span className="hidden pr-2 text-xs text-tideline-muted sm:inline">Click any town dot to open it</span>
          )}
        </div>

        <div className="tideline-glass-place pointer-events-auto relative flex flex-wrap items-center gap-1.5 rounded-full px-2.5 py-1 text-xs sm:text-sm">
          {canManage && (
            <button
              type="button"
              onClick={() => onOpenConsole(isRegion ? "region" : "town")}
              className="inline-flex items-center gap-2 rounded-full bg-tideline-abyss px-3.5 py-1 text-xs font-semibold text-white hover:opacity-90"
            >
              <span>Manage</span>
              {!isRegion && authority.openCount > 0 && (
                <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-tideline-magenta px-1.5 py-0.5 text-[11px] font-bold leading-none text-white tabular-nums">
                  {authority.openCount}
                </span>
              )}
            </button>
          )}
          {signedIn && !isRegion && (
            <>
              <span className="rounded-full border border-amber-300 bg-amber-100 px-2.5 py-1 text-xs font-semibold tabular-nums text-amber-900">
                $120.00 due
              </span>
              <span className="relative inline-flex rounded-full p-1.5 text-tideline-slate" aria-label="Action items">
                <BellIcon />
                <span className="absolute -right-0.5 -top-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-tideline-magenta px-1 text-[11px] font-bold text-white">
                  1
                </span>
              </span>
            </>
          )}
          {signedIn ? (
            <div className="relative">
              <button
                type="button"
                onClick={() => setAccountOpen((o) => !o)}
                className="flex items-center gap-1.5 rounded-full px-2 py-1 text-xs font-medium text-tideline-abyss hover:bg-black/5"
              >
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-tideline-abyss text-xs font-bold text-white">
                  {(me.displayName || me.email).slice(0, 2).toUpperCase()}
                </span>
                <span className="hidden max-w-28 truncate sm:inline">{me.displayName || me.email}</span>
              </button>
              {accountOpen && (
                <div className="absolute right-0 top-full z-30 mt-2 w-56 rounded-xl border border-tideline-line bg-tideline-paper py-1 text-left shadow-xl">
                  <div className="truncate px-3 py-2 text-xs text-tideline-muted">{me.email}</div>
                  {!isRegion &&
                    ["My account", "Payments", "Messages", "My profile", "My vessels", "My insurance"].map((label) => (
                      <div key={label} className="flex items-center justify-between px-3 py-1.5 text-xs text-tideline-abyss hover:bg-tideline-fog">
                        <span>{label}</span>
                        {label === "Messages" && <CountBadge count={1} label="unread" />}
                      </div>
                    ))}
                  <button
                    type="button"
                    onClick={() => {
                      setAccountOpen(false);
                      mockStore.setRole("visitor");
                    }}
                    className="block w-full border-t border-tideline-line px-3 py-1.5 text-left text-xs text-tideline-muted hover:bg-tideline-fog"
                  >
                    Sign out
                  </button>
                </div>
              )}
            </div>
          ) : (
            <>
              <button
                type="button"
                onClick={() => mockStore.setRole("customer")}
                className="rounded-full px-3 py-1 text-xs font-medium text-tideline-abyss hover:bg-black/5"
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => mockStore.setRole("customer")}
                className="rounded-full bg-tideline-magenta px-3 py-1 text-xs font-semibold text-white hover:bg-tideline-magenta-hover"
              >
                Create account
              </button>
            </>
          )}
        </div>
      </div>

      {/* Chart body: clickable town pins on Region chart, or Place glass summary on Town chart */}
      {isRegion ? (
        <div className="flex flex-1 items-center justify-center p-4 sm:p-8">
          <div className="grid w-full max-w-2xl grid-cols-1 gap-3 sm:grid-cols-3">
            {AUTHORITIES.map((a) => (
              <button
                key={a.slug}
                type="button"
                onClick={() => onSelectAuthority(a.slug)}
                className="tideline-glass-place space-y-1 rounded-2xl p-4 text-left transition-transform hover:-translate-y-0.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-sm font-bold text-tideline-abyss">
                    <span className="h-3 w-3 rounded-full bg-tideline-abyss ring-4 ring-black/10" />
                    {a.name.replace(" Harbor", "")}
                  </span>
                  <span className="text-xs font-semibold text-tideline-magenta">Open &rarr;</span>
                </div>
                <div className="text-xs text-tideline-muted">/{a.slug} &middot; {a.region}</div>
                <div className="text-xs text-tideline-slate">{a.openCount} open applications</div>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="pointer-events-none flex flex-col gap-3 p-4 sm:flex-row sm:items-end sm:justify-between sm:p-6">
          <div className="tideline-glass-place pointer-events-auto max-w-sm space-y-2.5 rounded-2xl p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-tideline-muted">Depth 1 &middot; Clear glass</span>
              <span className="font-mono text-xs font-semibold text-tideline-abyss">{authority.field}</span>
            </div>
            <h2 className="text-base font-bold text-tideline-abyss">{authority.name}</h2>
            <ul className="space-y-1 text-xs text-tideline-slate">
              <li>&#10003; Visitor &amp; {signedIn ? "Customer controls active" : "public harbor view"}</li>
              <li>
                {canManage
                  ? `✓ One Manage button (${role === "super" ? "Authority + Superuser tools" : "Authority Admin tools"})`
                  : `× ${role === "admin" ? `No grant for ${authority.name}` : "No Manage button"}`}
              </li>
            </ul>
            {canManage && (
              <button
                type="button"
                onClick={() => onOpenConsole("town")}
                className="inline-flex items-center gap-2 rounded-lg bg-tideline-abyss px-3.5 py-1.5 text-xs font-semibold text-white hover:opacity-90"
              >
                <span>Manage</span>
                {authority.openCount > 0 && <CountBadge count={authority.openCount} label="open applications" />}
              </button>
            )}
          </div>
        </div>
      )}

      <div className="px-4 text-xs text-tideline-muted">
        Chart (Depth 0) &middot; {isRegion ? "Region chart" : authority.name}
      </div>
    </div>
  );
}

function PrototypeRouteStub({ title }: { title: string }) {
  const { pathname } = useLocation();
  return (
    <div className="mx-auto max-w-2xl p-6">
      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
        <h1 className="text-lg font-bold text-slate-900">{title}</h1>
        <p className="text-sm text-slate-600">
          Mock route <code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">{pathname}</code> is wired to real navigation. Return to one of the live prototype pages below:
        </p>
        <div className="flex flex-wrap gap-2 text-xs">
          <Link to="/console/permits?tab=queue" className="rounded-lg bg-slate-900 px-3 py-1.5 font-semibold text-white">Review Applications</Link>
          <Link to="/console/activity" className="rounded-lg border border-slate-200 px-3 py-1.5 font-medium text-slate-700">Logbook</Link>
          <Link to="/console/users" className="rounded-lg border border-slate-200 px-3 py-1.5 font-medium text-slate-700">People</Link>
          <Link to="/console/authorities" className="rounded-lg border border-slate-200 px-3 py-1.5 font-medium text-slate-700">Authorities</Link>
        </div>
      </div>
    </div>
  );
}

function ConsoleOverlay({
  role,
  authority,
  consoleOrigin,
  onCloseToChart,
  onEnsureAuthorityContext,
}: {
  role: MockRole;
  authority: AuthorityMeta;
  consoleOrigin: "town" | "region";
  onCloseToChart: () => void;
  onEnsureAuthorityContext: () => void;
}) {
  const { me } = useAuth();
  const tenant = useTenant();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const isSuper = role === "super";
  const canAccess = consoleOrigin === "region" ? isSuper : mockStore.hasAuthorityAccess(authority.slug);

  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseToChart();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCloseToChart]);

  if (!canAccess) {
    return (
      <div
        data-veil-backdrop="1"
        onClick={(e) => {
          if (e.target === e.currentTarget) onCloseToChart();
        }}
        className="tideline-veil-desk relative z-20 flex min-h-screen cursor-pointer items-center justify-center p-6 pb-20"
      >
        <div className="tideline-glass-desk max-w-md cursor-default space-y-3 rounded-2xl p-6 text-center">
          <div className="inline-flex rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-800">
            Guard: RequireAdmin / Superuser
          </div>
          <h2 className="text-base font-bold text-tideline-abyss">Blocked from Console</h2>
          <p className="text-sm text-tideline-slate">
            {role === "admin"
              ? `Requires Superuser or an Admin grant for ${authority.name}. This Admin only holds a grant for Provincetown.`
              : "Requires Superuser or an Admin grant for this authority. Customers and Visitors stay on the chart."}
          </p>
          <button
            type="button"
            onClick={onCloseToChart}
            className="rounded-lg bg-tideline-abyss px-4 py-2 text-xs font-semibold text-white"
          >
            Return to chart
          </button>
        </div>
      </div>
    );
  }

  const activeAuthority = tenant?.name ?? authority.name;
  const openCount = authority.openCount;
  const unreadCount = authority.unreadCount;

  const groups: SidebarGroup[] = [
    {
      heading: "Helm Station",
      items: [
        { to: "/console/activity", label: "Logbook", requiresAuthority: true },
        { to: "/console/permits?tab=queue", label: "Review Applications", badge: openCount, requiresAuthority: true },
      ],
    },
    {
      heading: "Manifest",
      items: [
        { to: "/console/users", label: "People", requiresAuthority: true },
      ],
    },
    {
      heading: "Engine Room",
      items: [
        { to: "/console/permits?tab=permits", label: "Permits", requiresAuthority: true },
      ],
    },
    ...(isSuper
      ? ([
          {
            heading: "Platform",
            divider: true,
            items: [
              { to: "/console/authorities", label: "Authorities" },
              { to: "/console/accounts", label: "Accounts" },
            ],
          },
          {
            heading: "Compliance",
            divider: true,
            items: [{ to: "/console/compliance", label: "Overview" }],
          },
          {
            heading: "Tracker",
            divider: true,
            items: [{ to: "/console/tracker", label: "Items" }],
          },
        ] satisfies SidebarGroup[])
      : []),
  ];

  const isLinkActive = (to: string) => {
    const clean = to.split("?")[0];
    return pathname === clean || pathname.startsWith(`${clean}/`);
  };

  return (
    <div
      data-veil-backdrop="1"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCloseToChart();
      }}
      className="tideline-veil-desk relative z-20 flex min-h-screen cursor-pointer flex-col justify-center p-4 pb-20 sm:p-8 lg:px-12 lg:py-8"
      title="Click frosted chart margin to return to chart"
    >
      <div className="pointer-events-none mb-2 flex justify-center">
        <span className="rounded-full border border-tideline-line bg-tideline-paper/90 px-3 py-1 text-xs font-medium text-tideline-slate shadow-xs">
          Click frosted chart margin or press <code>Esc</code> to return to {consoleOrigin === "region" ? "Region chart" : authority.name}
        </span>
      </div>

      {/* Hovering Depth 3 Console Sheet */}
      <div
        data-sheet-card="1"
        className="tideline-glass-desk relative mx-auto flex h-[78vh] min-h-[540px] w-full max-w-6xl cursor-default flex-col overflow-hidden rounded-2xl border-t-[3px] border-t-tideline-abyss"
      >
        {/* Sheet Header */}
        <header className="flex flex-wrap items-center gap-2 border-b border-tideline-line px-4 py-3">
          <button
            type="button"
            onClick={() => setDrawerOpen((o) => !o)}
            aria-label="Toggle Console menu"
            className="rounded-lg p-1.5 text-tideline-slate hover:bg-tideline-fog md:hidden"
          >
            <MenuIcon open={drawerOpen} />
          </button>

          <div className="flex items-center gap-2">
            <span className="text-sm font-bold text-tideline-abyss sm:text-base">{activeAuthority}</span>
            <span className="rounded-sm bg-tideline-abyss px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-white">
              Console
            </span>
          </div>

          <div className="ml-auto flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => {
                onEnsureAuthorityContext();
                navigate("/console/permits?tab=queue");
              }}
              className="hidden rounded-lg bg-tideline-magenta px-3 py-1.5 font-semibold text-white hover:bg-tideline-magenta-hover sm:inline-block"
            >
              + Issue a permit
            </button>
            <span className="relative hidden rounded-lg p-1.5 text-tideline-slate sm:inline-flex" aria-label="Authority action items">
              <BellIcon />
              {openCount > 0 && (
                <span className="absolute -right-0.5 -top-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-tideline-magenta px-1 text-[11px] font-bold text-white">
                  {openCount}
                </span>
              )}
            </span>
            {me && <span className="hidden max-w-44 truncate text-tideline-muted lg:inline">{me.email}</span>}
            <button
              type="button"
              onClick={onCloseToChart}
              aria-label="Return to chart"
              title="Return to chart"
              className="rounded-lg border border-tideline-line bg-white p-1.5 text-tideline-slate hover:bg-tideline-fog hover:text-tideline-abyss"
            >
              <CloseIcon />
            </button>
          </div>
        </header>

        {/* Sheet Body: Sidebar + Real App Outlet */}
        <div className="relative flex min-h-0 flex-1">
          <aside
            aria-label="Console pages"
            className={`${drawerOpen ? "flex" : "hidden"} absolute inset-y-0 left-0 z-20 w-60 shrink-0 flex-col overflow-y-auto border-r border-tideline-line bg-tideline-paper/95 p-3 shadow-lg md:static md:flex md:bg-transparent md:shadow-none`}
          >
            <div className="flex-1 space-y-5">
              {groups.map((g, idx) => (
                <section key={g.heading} className={idx > 0 && g.divider ? "border-t border-tideline-line pt-4" : ""}>
                  <div className="mb-2">
                    <AdminSectionHeading section={g.heading} />
                  </div>
                  <div className="space-y-0.5">
                    {g.items.map((item) => {
                      const active = isLinkActive(item.to);
                      return (
                        <button
                          key={item.to}
                          type="button"
                          onClick={() => {
                            if (item.requiresAuthority) onEnsureAuthorityContext();
                            navigate(item.to);
                          }}
                          className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-1.5 text-left text-sm ${
                            active
                              ? "bg-slate-200 font-semibold text-slate-900"
                              : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                          }`}
                        >
                          <span>{item.label}</span>
                          {item.badge !== undefined && item.badge > 0 && <CountBadge count={item.badge} label={item.label} />}
                        </button>
                      );
                    })}
                  </div>
                </section>
              ))}
              {unreadCount > 0 && (
                <div className="px-3 text-xs text-tideline-muted">
                  Inbox unread: {unreadCount}
                </div>
              )}
            </div>
          </aside>

          <main className="min-w-0 flex-1 overflow-y-auto bg-slate-50">
            {isSuper && (
              <div className="mx-6 mt-4 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-700">
                <strong className="text-slate-900">Superuser · Option A audit:</strong> All authority permissions active without a grant. Writes record{" "}
                <code className="rounded bg-slate-100 px-1 py-0.5">actor_identity_id = Pete Whinn</code> and{" "}
                <code className="rounded bg-slate-100 px-1 py-0.5">actor_user_id = NULL</code>.
              </div>
            )}
            <Routes>
              <Route path="/console/permits" element={<AdminConsole />} />
              <Route path="/console/activity" element={<LogbookPage />} />
              <Route path="/console/users" element={<AdminUsers />} />
              <Route path="/console/authorities" element={isSuper ? <Municipalities /> : <Navigate to="/console/permits?tab=queue" replace />} />
              <Route path="/console/accounts" element={isSuper ? <PlatformPeople /> : <Navigate to="/console/permits?tab=queue" replace />} />
              <Route path="/console/compliance" element={isSuper ? <ComplianceOverview /> : <Navigate to="/console/permits?tab=queue" replace />} />
              <Route path="/console/tracker" element={isSuper ? <TrackerList /> : <Navigate to="/console/permits?tab=queue" replace />} />
              <Route path="*" element={<PrototypeRouteStub title="Linked Console sub-page" />} />
            </Routes>
          </main>
        </div>
      </div>
    </div>
  );
}

function PrototypeDock({
  role,
  view,
  activeSlug,
  simulatedPath,
  onSelectRole,
  onSelectView,
}: {
  role: MockRole;
  view: MockView;
  activeSlug: string | null;
  simulatedPath: string;
  onSelectRole: (r: MockRole) => void;
  onSelectView: (v: MockView) => void;
}) {
  return (
    <div
      aria-label="Prototype controls"
      className="fixed bottom-3 left-3 right-3 z-50 mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 rounded-2xl border border-tideline-line bg-tideline-paper/95 px-3 py-2 text-xs shadow-xl backdrop-blur-md"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-semibold uppercase tracking-wider text-tideline-muted">Role</span>
        {ROLE_INFO.map((r) => (
          <button
            key={r.id}
            type="button"
            onClick={() => onSelectRole(r.id)}
            className={`rounded-lg px-2.5 py-1 font-medium transition-colors ${
              role === r.id ? "bg-tideline-abyss text-white" : "bg-tideline-fog text-tideline-slate hover:text-tideline-abyss"
            }`}
          >
            {r.label}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-semibold uppercase tracking-wider text-tideline-muted">View</span>
        {(
          [
            { id: "console", label: "Console" },
            { id: "town-chart", label: "Town chart" },
            { id: "region-chart", label: "Region chart" },
          ] as const
        ).map((v) => (
          <button
            key={v.id}
            type="button"
            onClick={() => onSelectView(v.id)}
            className={`rounded-lg px-2.5 py-1 font-medium transition-colors ${
              view === v.id ? "bg-tideline-magenta text-white" : "bg-tideline-fog text-tideline-slate hover:text-tideline-abyss"
            }`}
          >
            {v.label}
          </button>
        ))}
      </div>

      <div className="hidden items-center gap-2 font-mono text-xs text-tideline-muted xl:flex">
        <span>{activeSlug ?? "root"}</span>
        <span>&middot;</span>
        <span className="font-semibold text-tideline-abyss">{simulatedPath}</span>
      </div>
    </div>
  );
}

function PrototypeInner({
  role,
  view,
  activeSlug,
  consoleOrigin,
  initialConsoleEntry,
  onSelectAuthority,
  onReturnToRegion,
  onOpenConsole,
  onCloseToChart,
  onEnsureAuthorityContext,
  onSelectRole,
  onSelectView,
}: {
  role: MockRole;
  view: MockView;
  activeSlug: string | null;
  consoleOrigin: "town" | "region";
  initialConsoleEntry: string;
  onSelectAuthority: (slug: string) => void;
  onReturnToRegion: () => void;
  onOpenConsole: (origin: "town" | "region") => void;
  onCloseToChart: () => void;
  onEnsureAuthorityContext: () => void;
  onSelectRole: (r: MockRole) => void;
  onSelectView: (v: MockView) => void;
}) {
  const authority = AUTHORITIES.find((a) => a.slug === activeSlug) ?? AUTHORITIES[0];
  const isRegionChart = view === "region-chart" || (view === "console" && consoleOrigin === "region");

  const simulatedPath =
    view === "region-chart"
      ? "/"
      : view === "town-chart"
        ? `/${authority.slug}`
        : initialConsoleEntry;

  return (
    <MemoryRouter key={initialConsoleEntry} initialEntries={[initialConsoleEntry]}>
      <div className="tideline-surface relative min-h-screen">
        <ChartScene
          isRegion={isRegionChart}
          authority={authority}
          onSelectAuthority={onSelectAuthority}
        />

        {view === "console" ? (
          <ConsoleOverlay
            role={role}
            authority={authority}
            consoleOrigin={consoleOrigin}
            onCloseToChart={onCloseToChart}
            onEnsureAuthorityContext={onEnsureAuthorityContext}
          />
        ) : (
          <ChartOverlay
            isRegion={view === "region-chart"}
            authority={authority}
            role={role}
            onSelectAuthority={onSelectAuthority}
            onReturnToRegion={onReturnToRegion}
            onOpenConsole={onOpenConsole}
          />
        )}

        <PrototypeDock
          role={role}
          view={view}
          activeSlug={activeSlug}
          simulatedPath={simulatedPath}
          onSelectRole={onSelectRole}
          onSelectView={onSelectView}
        />
      </div>
    </MemoryRouter>
  );
}

export function ConsoleNavigationApp(): ReactNode {
  const { role, activeSlug } = useMockStoreState();
  const [view, setView] = useState<MockView>("console");
  const [consoleOrigin, setConsoleOrigin] = useState<"town" | "region">("town");
  const [consoleEntry, setConsoleEntry] = useState<string>("/console/permits?tab=queue");

  useEffect(() => {
    const onNavigate = (event: Event) => {
      const href = (event as CustomEvent<{ href?: string }>).detail?.href ?? "/";
      const clean = href.split("?")[0].replace(/^\/+/, "");
      const seg = clean.split("/")[0];
      const matched = AUTHORITIES.find((a) => a.slug === seg);
      if (matched) {
        mockStore.setActiveSlug(matched.slug);
        if (clean.includes("/admin/")) {
          setConsoleOrigin("town");
          setConsoleEntry("/console/permits?tab=queue");
          setView("console");
        } else {
          setView("town-chart");
        }
        return;
      }
      setView("region-chart");
    };
    window.addEventListener("mock-navigate", onNavigate);
    return () => window.removeEventListener("mock-navigate", onNavigate);
  }, []);

  const contextSlug = view === "region-chart" ? null : activeSlug ?? "provincetown";

  function handleSelectRole(next: MockRole) {
    mockStore.setRole(next);
    if (next !== "super") {
      setConsoleOrigin("town");
      setConsoleEntry("/console/permits?tab=queue");
    }
  }

  function handleSelectView(next: MockView) {
    if (next === "console") {
      setConsoleOrigin("town");
      if (!mockStore.getActiveSlug()) mockStore.setActiveSlug("provincetown");
      setConsoleEntry("/console/permits?tab=queue");
    } else if (next === "town-chart" && !mockStore.getActiveSlug()) {
      mockStore.setActiveSlug("provincetown");
    }
    setView(next);
  }

  function handleOpenConsole(origin: "town" | "region") {
    setConsoleOrigin(origin);
    if (origin === "region" && role === "super") {
      setConsoleEntry("/console/authorities");
    } else {
      if (!mockStore.getActiveSlug()) mockStore.setActiveSlug("provincetown");
      setConsoleEntry("/console/permits?tab=queue");
    }
    setView("console");
  }

  function handleSelectAuthority(slug: string) {
    mockStore.setActiveSlug(slug);
    setConsoleOrigin("town");
    setView("town-chart");
  }

  function handleEnsureAuthorityContext() {
    if (!mockStore.getActiveSlug()) {
      mockStore.setActiveSlug("provincetown");
    }
    setConsoleOrigin("town");
  }

  return (
    <FlashProvider>
      <ContextSlugCtx value={contextSlug}>
        <TenantThemeProvider key={contextSlug ?? "root"} slug={contextSlug}>
          <AuthProvider key={`${role}:${contextSlug ?? "root"}`}>
            <PrototypeInner
              role={role}
              view={view}
              activeSlug={contextSlug}
              consoleOrigin={consoleOrigin}
              initialConsoleEntry={consoleEntry}
              onSelectAuthority={handleSelectAuthority}
              onReturnToRegion={() => setView("region-chart")}
              onOpenConsole={handleOpenConsole}
              onCloseToChart={() => setView(consoleOrigin === "region" ? "region-chart" : "town-chart")}
              onEnsureAuthorityContext={handleEnsureAuthorityContext}
              onSelectRole={handleSelectRole}
              onSelectView={handleSelectView}
            />
          </AuthProvider>
        </TenantThemeProvider>
      </ContextSlugCtx>
    </FlashProvider>
  );
}
