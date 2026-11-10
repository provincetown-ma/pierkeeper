import { useEffect, useMemo, useState } from "react";
import { usePageTitle } from "../usePageTitle";
import { Link, useSearchParams } from "react-router";
import { useTenant } from "../tenant/TenantThemeProvider";
import { useAuth } from "../auth/AuthProvider";
import { isTownAdmin } from "../auth/permissions";
import { useFlash } from "../flash/FlashProvider";
import { useMapData } from "../map/useMapData";
import { HarborMap, type MapPick } from "../map/HarborMap";
import { MOORING_STATUS_COLORS, MOORING_STATUS_LABELS } from "../map/featureStyles";
import { api } from "../auth/csrf";
import { useTowns } from "../map/useTowns";
import { useRegionTowns } from "../map/useRegionTowns";
import { contextHref, switchContext, useContextSlug } from "../tenant/context";
import type { Bbox } from "../lib/geoBounds";
import type { AvailableInventory } from "@harbor/core";
import { usePermitChoice } from "../permitform/usePermitChoice";
import { ApplyQuickForm } from "../permitform/ApplyQuickForm";
import { withInventory } from "../inventory/mapLayer";
import { unitTitle } from "../inventory/tree";

// The tenant root: the harbor map under the top bar (nav/AppLayout), with a side box that holds
// the apply form (the same quick form as /apply and the harbormaster's issue form). For a
// mooring, the harbor map itself is the picker: click a green mooring to claim it, or click the
// water to place a new one (the pin drags, and its swing circle turns green or red). For
// inventory (a kayak rack, a dinghy dock), a click on a group marker opens the form at that group,
// and a click on an open unit dot opens it with that unit chosen. The map is
// public (visitors land here). All navigation lives in the top bar.
export default function Harbor() {
  usePageTitle("Harbor map");
  const tenant = useTenant();
  const [search] = useSearchParams();
  const lng = search.has("lng") ? Number(search.get("lng")) : NaN;
  const lat = search.has("lat") ? Number(search.get("lat")) : NaN;
  const focus = Number.isFinite(lng) && Number.isFinite(lat) && Math.abs(lng) <= 180 && Math.abs(lat) <= 90 ? { lng, lat } : null;
  const flash = useFlash();
  const { me, loading } = useAuth();
  const { data } = useMapData();
  // ?mooring=<id> (a click on this town's mooring on the root map): the map starts on that
  // mooring and opens its card. An unknown id is ignored.
  const mooringId = search.get("mooring");
  const mooringAt = useMemo(() => {
    if (!mooringId) return null;
    const f = (data?.moorings as GeoJSON.FeatureCollection | undefined)?.features.find((x) => x.properties?.id === mooringId);
    const c = (f?.geometry as GeoJSON.Point | undefined)?.coordinates;
    return c ? { lng: c[0], lat: c[1] } : null;
  }, [data, mooringId]);
  const brand = tenant?.theme.primaryColor ?? "#0f172a";
  const title = tenant?.name ?? "Harbor Master";
  const c = usePermitChoice({ mode: "personal", loggedIn: !!me });
  // The inventory layers: what residents can apply for, read once. The map does not wait for
  // it: the layers (and a row per tree in the layer panel) are added when the data arrives.
  const [inventory, setInventory] = useState<AvailableInventory[] | null>(null);
  useEffect(() => {
    let live = true;
    api
      .GET("/inventory/available", {})
      .then(({ data: list }) => {
        if (live && list && list.length > 0) setInventory(list);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  const mapData = useMemo(() => (data ? withInventory(data, inventory) : data), [data, inventory]);
  const admin = isTownAdmin(me);
  // The other towns: every linked town in view draws its harbor, faded, from zoom 11 (the same
  // hook and limits as the root map). A click on one opens that town without a page load.
  const slug = useContextSlug();
  const { towns } = useTowns();
  const [view, setView] = useState<{ zoom: number; bounds: Bbox } | null>(null);
  const others = useRegionTowns({ towns, view, identity: me?.id ?? "anon", exclude: slug });
  // The side box can be minimized to free up the map — handy on small screens.
  const [collapsed, setCollapsed] = useState(false);
  // A map click on inventory that several permit types sell: the box first asks which permit.
  const [askType, setAskType] = useState<null | { typeIds: string[]; levelId?: string; unitId?: string }>(null);

  // openInventory opens the apply form in the side box for a permit type, at a group or with a
  // unit chosen. The person can still change the unit in the browser.
  function openInventory(typeId: string, at: { levelId?: string; unitId?: string }) {
    setAskType(null);
    setCollapsed(false);
    if (!c.choose(typeId, at)) flash.info("That permit is not open for applications right now.");
  }

  // pickInventory handles a click on a group marker or an open unit dot: with one permit type it
  // opens that type's form; with several it asks which permit first.
  function pickInventory(typeIds: string[], at: { levelId?: string; unitId?: string }) {
    const known = typeIds.filter((id) => c.types.some((t) => t.id === id));
    if (known.length === 0) {
      flash.info("Loading permits… try again in a moment.");
      return;
    }
    if (known.length === 1) {
      openInventory(known[0], at);
      return;
    }
    setCollapsed(false);
    setAskType({ typeIds: known, ...at });
  }

  function onInventoryUnitClick(unitId: string, typeIds: string[], status: "open" | "taken") {
    if (status === "taken") {
      const unit = c.types.flatMap((t) => t.inventory?.nodes ?? []).find((n) => n.id === unitId);
      flash.info(`${unit ? unitTitle(unit) : "This spot"} · Taken`);
      return;
    }
    pickInventory(typeIds, { unitId });
  }

  // The map places a mooring only while a mooring permit is chosen in the form.
  const placing = c.type?.spatialMode === "mooring";
  function onPick(p: MapPick) {
    if (p.kind === "mooring") {
      const m = c.moorings.find((x) => x.id === p.mooringId);
      if (!m?.available) {
        flash.info("That mooring is taken. Choose a green one, or click the water to place a new one.");
        return;
      }
      c.setMooringMode("existing");
      c.setMooringId(p.mooringId);
      return;
    }
    c.setMooringMode("new");
    void c.placeNew(p.lng, p.lat);
  }

  return (
    <div style={{ position: "absolute", inset: 0, overflow: "hidden" }}>
      {mapData ? (
        <HarborMap
          size="full"
          focus={focus ?? mooringAt}
          openMooring={mooringAt ? mooringId : null}
          data={mapData}
          brand={brand}
          admin={admin}
          towns={towns}
          currentTown={slug}
          others={others}
          onViewChange={(v) => setView({ zoom: v.zoom, bounds: v.bounds })}
          onTownClick={({ slug: to, path }) => switchContext(contextHref(to, path))}
          onPick={placing ? onPick : undefined}
          pin={
            placing && c.mooringMode === "new" && c.newPoint
              ? { lng: c.newPoint.lng, lat: c.newPoint.lat, radiusM: c.radiusM, valid: c.placement?.valid ?? null }
              : null
          }
          onPinMove={(lng, lat) => void c.placeNew(lng, lat)}
          // While a mooring is being placed, a click places it: the inventory layers do not answer.
          onInventoryGroupClick={placing ? undefined : (nodeId, typeIds) => pickInventory(typeIds, { levelId: nodeId })}
          onInventoryUnitClick={placing ? undefined : onInventoryUnitClick}
        />
      ) : null}

      {/* The apply box (minimizable). It scrolls on its own, so a long form never hides the map.
          On a phone it leaves 4.5rem on the right for the map controls (zoom, base map, layers). */}
      <div className="absolute top-4 left-4 bottom-4 md:bottom-44 z-10 flex w-96 max-w-[calc(100vw-4.5rem)] flex-col pointer-events-none">
      <div className="pointer-events-auto flex max-h-full flex-col rounded-2xl bg-white/95 shadow-xl">
      <div className="p-5 pb-3">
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

      </div>
        {!collapsed && (
          <div className="min-h-0 overflow-y-auto px-5 pb-5 text-sm">
            {loading ? (
              <p className="text-slate-400">Loading…</p>
            ) : (
              <>
                <p className="mb-3 text-slate-500">Apply for a mooring or another permit in {title}.</p>
                {askType && (
                  <div role="group" aria-label="Which permit?" className="mb-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <p className="mb-2 text-slate-700">More than one permit uses this spot. Which permit do you want?</p>
                    <div className="flex flex-wrap gap-2">
                      {askType.typeIds.map((id) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => openInventory(id, { levelId: askType.levelId, unitId: askType.unitId })}
                          className="rounded-full border px-3 py-1 text-sm font-medium text-slate-700 hover:bg-white"
                          style={{ borderColor: brand }}
                        >
                          {c.types.find((t) => t.id === id)?.name ?? "Permit"}
                        </button>
                      ))}
                      <button type="button" onClick={() => setAskType(null)} className="px-2 py-1 text-sm text-slate-500 hover:underline">
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
                <ApplyQuickForm key={me?.email ?? "anon"} c={c} brand={brand} loggedIn={!!me} authReady={!loading} compact hostMap />
                {!me && !c.type && (
                  <p className="mt-3 text-slate-500">
                    <Link to="/login" className="hover:underline" style={{ color: brand }}>Sign in</Link> to see your permits and boats.
                  </p>
                )}
              </>
            )}
          </div>
        )}
      </div>
      </div>

      {/* Legend — mooring status key (colors live once in featureStyles) + restricted areas.
          "Expired – reserved" is public (a held spot in its renewal grace); the fully-hidden
          expired/removed/derelict statuses live behind the admin "Show expired & derelict" toggle. */}
      <div className="hidden md:block absolute bottom-6 left-4 z-10 rounded-xl bg-white/90 shadow-sm px-4 py-3 text-xs text-slate-600 space-y-1">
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
