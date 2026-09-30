import { createContext, useContext, useEffect, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { navAreaForPath, type NavArea } from "./navLinks";
import { ResidentBar } from "./ResidentBar";
import { AdminBar, AdminSidebar } from "./AdminNav";

// A page may override the area its path implies. The layout owns the value; a page
// sets it with useNavArea.
const AreaOverride = createContext<(area: NavArea | null) => void>(() => {});

// useNavArea puts the current page in an area other than the one its path implies:
// "admin" for an admin reading another person's record on a shared URL, "none" for a
// page with its own header (the marketing page). null keeps the default. The override
// ends when the page unmounts.
export function useNavArea(area: NavArea | null) {
  const set = useContext(AreaOverride);
  useEffect(() => {
    set(area);
    return () => set(null);
  }, [area, set]);
}

// AppLayout frames every page with the navigation of its area. The page (the Outlet)
// stays at ONE position in the tree whatever the area is, so a page that switches the
// area is never unmounted and mounted again by the switch.
export function AppLayout() {
  const { pathname } = useLocation();
  const [override, setOverride] = useState<NavArea | null>(null);
  const area = override ?? navAreaForPath(pathname);
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Close the phone drawer on every navigation.
  useEffect(() => setDrawerOpen(false), [pathname]);

  return (
    <AreaOverride.Provider value={setOverride}>
      {/* The screen height less the environment banner, which the server puts above the
          app on non-production deployments (it sets --env-banner-h; 0 in production). */}
      <div className="min-h-[calc(100vh-var(--env-banner-h,0px))] flex flex-col bg-slate-50">
        {area === "resident" && <ResidentBar />}
        {area === "admin" && <AdminBar drawerOpen={drawerOpen} onToggleDrawer={() => setDrawerOpen((o) => !o)} />}
        <div className="relative flex flex-1">
          {area === "admin" && <AdminSidebar drawerOpen={drawerOpen} />}
          <div className="relative flex-1 min-w-0">
            <Outlet />
          </div>
        </div>
      </div>
    </AreaOverride.Provider>
  );
}
