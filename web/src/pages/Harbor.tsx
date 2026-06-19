import { useCallback, useEffect, useState, type ReactNode } from "react";
import { usePageTitle } from "../usePageTitle";
import { Link, useLocation } from "react-router-dom";
import { useTenant } from "../tenant/TenantThemeProvider";
import { useAuth } from "../auth/AuthProvider";
import { useMapData } from "../map/useMapData";
import { MapView, type MapPick } from "../map/MapView";
import { MOORING_STATUS_COLORS, MOORING_STATUS_LABELS } from "../map/featureStyles";
import { ApplyPanel } from "../map/ApplyPanel";
import { api } from "../auth/csrf";
import { geo, type Point } from "../lib/geojson";
import type { components } from "@harbor/core";

// Pick is a map pick decorated with the server's validity preview + the swing radius.
type Pick = MapPick & { valid?: boolean; reasons?: string[]; radiusM?: number; minDepthM?: number };

// The admin overlay nav, organized by intent so it scales as features grow:
//   Operations — act on live work (review queue, money)
//   Records    — browse who/what the municipality has (directory + ledgers)
//   Setup      — configure the catalogs that drive everything else
// `badge` opts a link into an admin count badge: "open" = open applications awaiting review,
// "pendingPermits" = active permits awaiting an HM permit number.
type BadgeKind = "open" | "pendingPermits";
type NavLink = { to: string; label: string; badge?: BadgeKind };
const ADMIN_NAV_GROUPS: { heading: string; links: NavLink[] }[] = [
  {
    heading: "Operations",
    links: [
      { to: "/admin/applications", label: "Review applications", badge: "open" },
      { to: "/admin/applications#payments", label: "Payments" },
    ],
  },
  {
    heading: "Records",
    links: [
      { to: "/admin/users", label: "Users" },
      { to: "/admin/vessels", label: "Vessels" },
      { to: "/admin/permits", label: "Permits", badge: "pendingPermits" },
    ],
  },
  {
    heading: "Setup",
    links: [
      { to: "/admin/harbor", label: "Harbor Settings" },
      { to: "/admin/permit-types", label: "Permit types" },
      { to: "/admin/vessel-types", label: "Vessel types" },
      { to: "/admin/profile-fields", label: "Applicant fields" },
    ],
  },
];

// Personal links — shown to every signed-in user (admins own vessels/permits too).
const ACCOUNT_LINKS: NavLink[] = [
  { to: "/applications", label: "My applications" },
  { to: "/account/profile", label: "My profile" },
  { to: "/account/vessels", label: "My vessels" },
  { to: "/account/insurance", label: "My insurance" },
];

// NavGroup renders an intent label (e.g. "Setup") over its links.
function NavGroup({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    <div className="pt-1">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">{heading}</div>
      <div className="space-y-1">{children}</div>
    </div>
  );
}

// NavItem is a single brand-colored overlay link; children may include a badge.
function NavItem({ to, brand, children }: { to: string; brand: string; children: ReactNode }) {
  return (
    <Link to={to} className="flex items-center gap-2 hover:underline" style={{ color: brand }}>
      {children}
    </Link>
  );
}

// The tenant root: a full-bleed harbor map with an overlaid action menu. The map is
// public (visitors land here); the overlay adapts to auth state.
export default function Harbor() {
  usePageTitle("Harbor map");
  const tenant = useTenant();
  const { me, loading, logout } = useAuth();
  const { data } = useMapData();
  const brand = tenant?.theme.primaryColor ?? "#0f172a";
  const title = tenant?.name ?? "Harbor Master";
  // A tenant admin here, or a platform super-admin (any host) — mirrors the backend's IsAdminHere.
  const isAdmin = me?.role === "admin" || !!me?.isPlatformAdmin;

  const location = useLocation();
  // The Apply page hands the built-in Mooring type off here via navigation state.
  const [applyMode, setApplyMode] = useState(() => (location.state as { apply?: boolean } | null)?.apply === true);
  const [pick, setPick] = useState<Pick | null>(null);
  // The picked vessel drives the swing circle: its id is sent to the validator (so the
  // server computes radiusM) and its LOA gives an instant local circle before the response.
  const [selectedVesselId, setSelectedVesselId] = useState<string | null>(null);
  const [selectedVesselLoaFt, setSelectedVesselLoaFt] = useState<number | null>(null);
  const [openCount, setOpenCount] = useState(0);
  // Active permits awaiting an HM permit number (empty permit_number = pending). Feeds the
  // Permits nav badge.
  const [pendingPermits, setPendingPermits] = useState(0);
  // The action overlay can be minimized to free up the map — handy on small screens.
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    if (!isAdmin) return;
    void api.GET("/admin/applications/open-count").then(({ data }) => setOpenCount((data as { count: number })?.count ?? 0));
    void api.GET("/admin/permits/pending-count").then(({ data }) => setPendingPermits((data as { count: number })?.count ?? 0));
  }, [isAdmin]);

  // Resolve a nav link's badge count (0 = no badge rendered).
  const badgeCount = (kind: BadgeKind | undefined): number =>
    kind === "open" ? openCount : kind === "pendingPermits" ? pendingPermits : 0;

  // validatePoint previews a candidate placement against the server (placeable iff inside a
  // mooring field, clear of restricted areas + other moorings). It validates WITH the picked
  // vessel so the server returns its swing radius (radiusM) — the source of truth on the circle.
  const validatePoint = useCallback(
    async (lng: number, lat: number) => {
      const point: Point = { type: "Point", coordinates: [lng, lat] };
      const body: components["schemas"]["ValidateRequest"] = {
        point: geo(point),
        vesselId: selectedVesselId ?? undefined,
      };
      const { data: res } = await api.POST("/moorings/validate", { body });
      setPick((prev) =>
        prev && prev.kind === "point" && prev.lng === lng && prev.lat === lat
          ? { ...prev, valid: res?.valid, reasons: res?.reasons, radiusM: res?.radiusM, minDepthM: res?.minDepthM }
          : prev,
      );
    },
    [selectedVesselId],
  );

  // Live depth-on-hover probe: server-authoritative depth-below-MLLW at a point (meters), or
  // null off-coverage. Always passed; MapView only shows the readout when a survey exists. A
  // network failure on this best-effort, per-mousemove probe collapses to null ("No depth data")
  // rather than an unhandled rejection.
  const depthProbe = useCallback(async (lng: number, lat: number): Promise<number | null> => {
    try {
      const { data: res } = await api.GET("/map/depth-at", { params: { query: { lng, lat } } });
      return res?.depthM ?? null;
    } catch {
      return null;
    }
  }, []);

  async function onPick(p: MapPick) {
    if (p.kind === "mooring") {
      setPick(p);
      return;
    }
    // point: preview validity + swing radius against the server.
    setPick({ ...p });
    await validatePoint(p.lng, p.lat);
  }

  // When the selected vessel changes while a point pick is active, re-validate so the
  // radius + validity reflect the new boat.
  useEffect(() => {
    if (pick && pick.kind === "point") void validatePoint(pick.lng, pick.lat);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedVesselId]);

  return (
    <div style={{ position: "absolute", inset: 0, overflow: "hidden" }}>
      {data ? (
        <MapView
          data={data}
          brand={brand}
          onPick={applyMode ? onPick : undefined}
          candidate={
            applyMode && pick && pick.kind === "point"
              ? {
                  lng: pick.lng,
                  lat: pick.lat,
                  // Server radiusM is authoritative; before it lands, preview from the vessel's
                  // LOA (feet→meters) + the harbor's swing allowance (matching the server's formula).
                  radiusM:
                    pick.radiusM ??
                    (selectedVesselLoaFt != null
                      ? selectedVesselLoaFt * 0.3048 + (data?.settings.mooringSwingAllowanceM ?? 5)
                      : undefined),
                  valid: pick.valid,
                }
              : null
          }
          onCandidateMove={(lng, lat) => {
            setPick((p) => (p ? { ...p, kind: "point", lng, lat } : { kind: "point", lng, lat }));
            void validatePoint(lng, lat);
          }}
          depthProbe={depthProbe}
        />
      ) : null}

      {applyMode && pick && (
        <ApplyPanel
          pick={pick}
          brand={brand}
          depthUnit={data?.settings.depthUnit}
          onClose={() => { setPick(null); setApplyMode(false); }}
          onVesselChange={(id, loa) => {
            setSelectedVesselId(id);
            setSelectedVesselLoaFt(loa);
          }}
        />
      )}
      {applyMode && !pick && (
        <div className="absolute top-4 right-4 z-20 rounded-xl bg-white/95 shadow px-4 py-3 text-sm text-slate-600">
          Click inside a green mooring field for a new spot, or a mooring to claim it.
          <button onClick={() => setApplyMode(false)} className="ml-3 text-slate-400 hover:text-slate-600">cancel</button>
        </div>
      )}

      {/* Action overlay (minimizable) */}
      <div className="absolute top-4 left-4 z-10 w-72 max-w-[85vw] rounded-2xl bg-white/95 shadow-xl p-5">
        <div className="flex items-center gap-2">
          <h1 className="flex-1 min-w-0 truncate text-xl font-bold" style={{ color: brand }}>{title}</h1>
          <button
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? "Expand menu" : "Minimize menu"}
            aria-expanded={!collapsed}
            className="shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
              strokeLinecap="round" strokeLinejoin="round"
              className={`transition-transform ${collapsed ? "" : "rotate-180"}`} aria-hidden="true">
              <path d="M6 9l6 6 6-6" />
            </svg>
          </button>
        </div>

        {!collapsed && (loading ? (
          <p className="text-slate-400 text-sm mt-3">Loading…</p>
        ) : me ? (
          <div className="mt-3 max-h-[70vh] overflow-y-auto space-y-3 text-sm">
            <p className="text-slate-600">
              Signed in as <span className="font-medium">{me.email}</span>
            </p>
            <button onClick={() => setApplyMode(true)} className="w-full rounded-lg px-3 py-2 text-white font-medium" style={{ background: brand }}>
              Get a mooring
            </button>
            <Link to="/apply" className="block hover:underline" style={{ color: brand }}>Apply for a permit</Link>

            {isAdmin && ADMIN_NAV_GROUPS.map((group) => (
              <NavGroup key={group.heading} heading={group.heading}>
                {group.links.map((link) => {
                  const count = badgeCount(link.badge);
                  return (
                    <NavItem key={link.to} to={link.to} brand={brand}>
                      {link.label}
                      {count > 0 && (
                        <span className="inline-flex items-center justify-center rounded-full bg-red-600 text-white text-xs font-bold min-w-[1.25rem] h-5 px-1.5">{count}</span>
                      )}
                    </NavItem>
                  );
                })}
              </NavGroup>
            ))}

            <NavGroup heading="My account">
              {ACCOUNT_LINKS.map((link) => (
                <NavItem key={link.to} to={link.to} brand={brand}>{link.label}</NavItem>
              ))}
            </NavGroup>

            <button onClick={() => void logout()} className="text-slate-500 hover:underline pt-1">
              Sign out
            </button>
          </div>
        ) : (
          <div className="mt-3 space-y-3 text-sm">
            <p className="text-slate-500">Find and reserve a mooring in {title}.</p>
            <button
              onClick={() => setApplyMode(true)}
              className="w-full rounded-lg px-3 py-2 text-white font-medium"
              style={{ background: brand }}
            >
              Get a mooring
            </button>
            <Link to="/apply" className="block hover:underline" style={{ color: brand }}>Apply for a permit</Link>
            <div className="flex gap-3">
              <Link to="/login" className="hover:underline" style={{ color: brand }}>Sign in</Link>
              <Link to="/register" className="hover:underline" style={{ color: brand }}>Create account</Link>
            </div>
          </div>
        ))}
      </div>

      {/* Legend — mooring status key (colors live once in featureStyles) + restricted areas.
          "Expired – reserved" is public (a held spot in its renewal grace); the fully-hidden
          expired/removed/derelict statuses live behind the admin "Show expired & derelict" toggle. */}
      <div className="hidden md:block absolute bottom-6 left-4 z-10 rounded-xl bg-white/90 shadow px-4 py-3 text-xs text-slate-600 space-y-1">
        {(["available", "applied_for", "assigned", "inactive", "expired_reserved"] as const).map((s) => (
          <div key={s}>
            <span className="inline-block w-3 h-3 rounded-full align-middle mr-2" style={{ background: MOORING_STATUS_COLORS[s] }} />
            {MOORING_STATUS_LABELS[s]}
          </div>
        ))}
        <div><span className="inline-block w-3 h-3 align-middle mr-2" style={{ background: "#dc2626", opacity: 0.4 }} />Restricted area</div>
      </div>
    </div>
  );
}
