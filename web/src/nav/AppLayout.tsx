import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { Outlet, useLocation, useNavigate } from "react-router";
import { useAuth } from "../auth/AuthProvider";
import { FeedbackButton } from "../feedback/FeedbackButton";
import { useTenant } from "../tenant/TenantThemeProvider";
import { ChartBackdrop } from "../tideline/ChartBackdrop";
import { TIDELINE_COLORS } from "../tideline/tokens";
import { AdminBar, AdminSidebar } from "./AdminNav";
import { ImpersonationBar } from "./ImpersonationBar";
import { ResidentBar } from "./ResidentBar";
import { navAreaForPath, type NavArea } from "./navLinks";

// The path decides the area (navAreaForPath). The one override is "none": a page with
// its own header (the marketing page) hides the bar. The layout owns the value.
const AreaOverride = createContext<(area: NavArea | null) => void>(() => {});

// useNavArea("none") hides the navigation for the current page; null keeps the default.
// It never moves a page into the other area: the URL alone decides that, so a click never
// changes a person's context by surprise. The override ends when the page unmounts.
export function useNavArea(area: "none" | null) {
  const set = useContext(AreaOverride);
  useEffect(() => {
    set(area);
    return () => set(null);
  }, [area, set]);
}

// AppLayout frames every page with the navigation of its area. The page (the Outlet)
// stays at ONE position in the tree across resident/none switches, so a page that hides
// the bar is never unmounted and mounted again by the switch. Console routes render inside
// the Tideline Depth 3 hovering Console sheet over the frosted chart.
export function AppLayout() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const tenant = useTenant();
  const { me } = useAuth();
  const [override, setOverride] = useState<NavArea | null>(null);
  const area = override ?? navAreaForPath(pathname);
  const cleanPath = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  const floatingBar = area === "resident" && (cleanPath === "/" || cleanPath === "/explore");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const barRef = useRef<HTMLDivElement>(null);
  const [barHeightPx, setBarHeightPx] = useState<number | null>(null);

  // Close the phone drawer on every navigation.
  useEffect(() => setDrawerOpen(false), [pathname]);

  const impersonating = !!me?.impersonation;
  useLayoutEffect(() => {
    const el = barRef.current;
    if (!impersonating || !el) {
      setBarHeightPx(null);
      return;
    }
    const measure = () => {
      const h = Math.round(el.getBoundingClientRect().height);
      if (h > 0) setBarHeightPx(h);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [impersonating]);

  const layoutStyle = impersonating
    ? ({ "--impersonation-bar-h": barHeightPx ? `${barHeightPx}px` : "2.75rem" } as CSSProperties)
    : undefined;

  const closeToChart = useCallback(() => navigate("/"), [navigate]);

  useEffect(() => {
    if (area !== "admin") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      if (drawerOpen) {
        setDrawerOpen(false);
        return;
      }
      closeToChart();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [area, drawerOpen, closeToChart]);

  return (
    <AreaOverride value={setOverride}>
      {/* The screen height less the environment banner, which the server puts above the
          app on non-production deployments (it sets --env-banner-h; 0 in production). */}
      {area === "admin" ? (
        <div
          className="tideline-surface tideline-type relative min-h-[calc(100vh-var(--env-banner-h,0px))] overflow-hidden"
          style={layoutStyle}
        >
          <ImpersonationBar barRef={barRef} />

          <div
            aria-hidden="true"
            className="pointer-events-none fixed inset-x-0 bottom-0 top-[calc(var(--env-banner-h,0px)+var(--impersonation-bar-h,0px))] overflow-hidden print:hidden"
            style={{ backgroundColor: TIDELINE_COLORS.deep }}
          >
            <ChartBackdrop />
          </div>

          <div
            data-veil-backdrop="1"
            onClick={(e) => {
              if (e.target === e.currentTarget) closeToChart();
            }}
            className="tideline-veil-desk relative z-20 flex min-h-[calc(100vh-var(--env-banner-h,0px)-var(--impersonation-bar-h,0px))] cursor-pointer flex-col justify-center p-4 pb-20 sm:p-8 lg:px-12 lg:py-8 print:min-h-0 print:cursor-default print:bg-transparent print:p-0"
            title="Click frosted chart margin to return to chart"
          >
            <div className="pointer-events-none mb-2 flex justify-center print:hidden">
              <span className="max-w-full rounded-full border border-tideline-line bg-tideline-paper/90 px-3 py-1 text-center text-xs font-medium text-tideline-slate shadow-xs">
                Click frosted chart margin or press <code>Esc</code> to return to {tenant?.name ?? "Region chart"}
              </span>
            </div>

            <div
              data-sheet-card="1"
              className="tideline-glass-desk tideline-console-sheet relative mx-auto flex h-[calc(100dvh-var(--env-banner-h,0px)-var(--impersonation-bar-h,0px)-5.5rem)] max-h-[820px] min-h-[420px] w-full max-w-6xl cursor-default flex-col overflow-hidden rounded-2xl border-t-[3px] border-t-tideline-abyss sm:min-h-[540px] print:h-auto print:max-h-none print:min-h-0 print:rounded-none print:border-0 print:bg-transparent print:shadow-none"
            >
              <AdminBar
                drawerOpen={drawerOpen}
                onToggleDrawer={() => setDrawerOpen((o) => !o)}
                onCloseToChart={closeToChart}
              />
              <div className="relative flex min-h-0 flex-1">
                <AdminSidebar drawerOpen={drawerOpen} onCloseDrawer={() => setDrawerOpen(false)} />
                <div className="relative min-w-0 flex-1 overflow-y-auto bg-tideline-fog/60 print:overflow-visible print:bg-transparent">
                  <Outlet />
                </div>
              </div>
            </div>
          </div>
          {/* The feedback button (#25): in the corner of every page, for a signed-in person. */}
          <FeedbackButton />
        </div>
      ) : (
        <div
          className="min-h-[calc(100vh-var(--env-banner-h,0px))] flex flex-col bg-slate-50"
          style={layoutStyle}
          data-floating-bar={floatingBar ? "true" : undefined}
        >
          <ImpersonationBar barRef={barRef} />
          {area === "resident" && <ResidentBar floating={floatingBar} />}
          <div className="relative flex flex-1">
            <div className="relative flex-1 min-w-0">
              <Outlet />
            </div>
          </div>
          {/* The feedback button (#25): in the corner of every page, for a signed-in person. */}
          <FeedbackButton />
        </div>
      )}
    </AreaOverride>
  );
}
