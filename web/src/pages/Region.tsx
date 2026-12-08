import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { usePageTitle } from "../usePageTitle";
import { useAuth, type MembershipList } from "../auth/AuthProvider";
import { clientFor } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { activityBounds, bboxOf } from "../lib/geoBounds";
import { useFrameMap } from "../map/useFrameMap";
import { useFrameTowns } from "../map/MapFrame";
import { loadRegionTown } from "../map/useRegionTowns";
import type { MapData } from "../map/useMapData";
import type { StartView } from "../map/startView";
import { contextHref, switchContext } from "../tenant/context";
import { preloadTown, townIsCached } from "../tenant/townCache";
import { AddTownDialog } from "../tideline/AddTownDialog";
import { ChartControls, type ChartRegion } from "../tideline/ChartControls";
import { TownSheet, type TownSheetTown } from "../tideline/TownSheet";

// The view that frames New England (CT, RI, MA, NH, VT and ME).
const NEW_ENGLAND: StartView = { center: [-70.9, 43.2], zoom: 6 };
const TOWN_SEARCH_ZOOM = 12;

// Return the geoid or slug identifier for a town feature.
export function featureTownId(feature: GeoJSON.Feature | null): string | null {
  if (!feature) return null;
  const props = feature.properties;
  if (typeof props?.geoid === "string" && props.geoid.trim()) return props.geoid.trim();
  if (typeof props?.slug === "string" && props.slug.trim()) return props.slug.trim();
  if (typeof feature.id === "string" && feature.id.trim()) return feature.id.trim();
  if (typeof feature.id === "number") return String(feature.id);
  return null;
}

// Convert GeoJSON town properties into TownSheet metadata.
export function townFromFeature(feature: GeoJSON.Feature): TownSheetTown {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const str = (key: string) =>
    typeof props[key] === "string" && props[key].trim() ? props[key].trim() : undefined;
  const num = (key: string) =>
    typeof props[key] === "number" && Number.isFinite(props[key]) ? props[key] : undefined;
  const name = str("name") ?? str("municipality") ?? str("slug") ?? "Harbor";
  const geoid =
    str("geoid") ??
    (typeof feature.id === "string" && feature.id.trim() ? feature.id.trim() : undefined);
  return {
    geoid,
    name,
    state: str("state"),
    suggestedSlug: str("suggestedSlug"),
    slug: str("slug"),
    municipality: str("municipality"),
    color: str("color"),
    website: str("website"),
    hidden: props.hidden === true ? true : undefined,
    vhfChannel: str("vhfChannel") ?? str("vhf_channel"),
    season: str("season"),
    description: str("description"),
    waitlistCount: num("waitlistCount") ?? num("waitlist_count"),
  };
}

// Manage town selection, public harbor loading, and camera fly-to transitions on the chart.
export function useChartSelection(identity: string, towns?: GeoJSON.FeatureCollection | null) {
  const [rawSelectedFeature, setSelectedFeature] = useState<GeoJSON.Feature | null>(null);
  const [harborState, setHarborState] = useState<{
    slug: string;
    data: MapData | null;
    loading: boolean;
  }>({ slug: "", data: null, loading: false });
  const flySeqRef = useRef(0);
  const [flyTo, setFlyTo] = useState<{ center: [number, number]; zoom: number; seq: number } | null>(
    null,
  );
  const switchingRef = useRef(false);

  const selectedTownId = useMemo(() => featureTownId(rawSelectedFeature), [rawSelectedFeature]);
  const selectedFeature = useMemo(() => {
    if (!rawSelectedFeature) return null;
    if (!towns?.features?.length || !selectedTownId) return rawSelectedFeature;
    return towns.features.find((f) => featureTownId(f) === selectedTownId) ?? rawSelectedFeature;
  }, [rawSelectedFeature, towns, selectedTownId]);
  const selectedTown = useMemo(
    () => (selectedFeature ? townFromFeature(selectedFeature) : null),
    [selectedFeature],
  );
  const selectedSlug = selectedTown?.slug ?? "";

  useEffect(() => {
    if (!selectedSlug) {
      setHarborState({ slug: "", data: null, loading: false });
      return;
    }
    let cancelled = false;
    setHarborState({ slug: selectedSlug, data: null, loading: true });
    void loadRegionTown(identity, selectedSlug).then((data) => {
      if (!cancelled) {
        setHarborState({ slug: selectedSlug, data, loading: false });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [identity, selectedSlug]);

  const flyToLocation = useCallback((center: [number, number], zoom: number) => {
    flySeqRef.current += 1;
    setFlyTo({ center, zoom, seq: flySeqRef.current });
  }, []);

  const selectTownFromMap = useCallback((feature: GeoJSON.Feature) => {
    setSelectedFeature(feature);
  }, []);

  const selectTownFromSearch = useCallback(
    (feature: GeoJSON.Feature) => {
      setSelectedFeature(feature);
      const box = bboxOf(feature.geometry);
      if (box) {
        flyToLocation([(box[0] + box[2]) / 2, (box[1] + box[3]) / 2], TOWN_SEARCH_ZOOM);
      }
    },
    [flyToLocation],
  );

  const selectRegion = useCallback(
    (region: ChartRegion) => {
      flyToLocation(region.center, region.zoom);
    },
    [flyToLocation],
  );

  const clearSelection = useCallback(() => {
    setSelectedFeature(null);
  }, []);

  const openTown = useCallback((slug: string) => {
    if (switchingRef.current) return;
    const go = () => {
      switchingRef.current = false;
      switchContext(contextHref(slug, "/"));
    };
    if (townIsCached(slug)) {
      go();
      return;
    }
    switchingRef.current = true;
    void preloadTown(slug).then(go);
  }, []);

  const isCurrentSlug = Boolean(selectedSlug) && harborState.slug === selectedSlug;
  const harborData = isCurrentSlug ? harborState.data : null;
  const loadingHarbor = Boolean(selectedSlug) && (!isCurrentSlug || harborState.loading);

  return {
    selectedFeature,
    selectedTownId,
    selectedTown,
    harborData,
    loadingHarbor,
    flyTo,
    selectTownFromMap,
    selectTownFromSearch,
    selectRegion,
    clearSelection,
    openTown,
  };
}

// Region is the map of the towns at the root, for a signed-in person. Opening "/" never
// redirects: the landing by role applies only at sign-in (auth/landing.ts). Every New England
// town is on the map (GET /towns). The map starts on New England. When the person holds a permit
// or an application in a town (GET /auth/memberships, hasActivity), it then frames those towns,
// once, and not after the person moved the map (HarborMap `fit`), and only when this page made the
// map. A click on another town opens its TownSheet. At zoom 11 or more the map also draws the harbor of
// each town in view that uses PierKeeper (useRegionTowns, at most six).
//
// The map is the ONE map (map/MapFrame.tsx): this page creates none. It hands its options to the
// frame (useFrameMap) and renders the slot where the map goes.
export default function Region() {
  usePageTitle("Map");
  const navigate = useNavigate();
  const flash = useFlash();
  const { towns, failed, includeHidden, setIncludeHidden, refreshTowns } = useFrameTowns();
  const { me, loading, fetchMemberships } = useAuth();
  const isSuperAdmin = Boolean(me?.isPlatformAdmin);
  const [memberships, setMemberships] = useState<MembershipList | null>(null);
  const [curationBusy, setCurationBusy] = useState(false);
  const [addTarget, setAddTarget] = useState<{
    feature: GeoJSON.Feature;
    town: TownSheetTown;
  } | null>(null);
  const viewerIdentity = me?.id ?? "anon";
  const {
    selectedFeature,
    selectedTownId,
    selectedTown,
    harborData,
    loadingHarbor,
    flyTo,
    selectTownFromMap,
    selectTownFromSearch,
    selectRegion,
    clearSelection,
    openTown,
  } = useChartSelection(viewerIdentity, towns);

  useEffect(() => {
    if (!isSuperAdmin && includeHidden) setIncludeHidden(false);
  }, [isSuperAdmin, includeHidden, setIncludeHidden]);

  const handleSetHidden = useCallback(
    async (town: TownSheetTown, hidden: boolean) => {
      if (!town.geoid) return;
      setCurationBusy(true);
      try {
        await apiCall(
          () =>
            clientFor(null).PUT("/admin/towns/{geoid}/hidden", {
              params: { path: { geoid: town.geoid! } },
              body: { hidden },
            }),
          {
            flash,
            success: hidden
              ? `${town.name} is hidden from Pierkeeper.`
              : `${town.name} is visible in Pierkeeper.`,
            errors: { 409: "Remove the municipality link before hiding this town." },
            onSuccess: () => {
              if (hidden && !includeHidden) clearSelection();
              refreshTowns();
            },
          },
        );
      } finally {
        setCurationBusy(false);
      }
    },
    [flash, includeHidden, clearSelection, refreshTowns],
  );

  // Load the memberships once, for the frame. With none (or an error) the map stays on New England.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const ml = await fetchMemberships().catch(() => null);
      if (!cancelled) setMemberships(ml);
    })();
    return () => {
      cancelled = true;
    };
    // Run once on mount: the auth-context fns are recreated each render, so listing them as deps
    // would re-run the effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fit = useMemo(() => activityBounds(towns, memberships?.municipalities ?? []), [towns, memberships]);

  const slot = useFrameMap({
    identity: loading ? undefined : viewerIdentity,
    brand: "#0f172a",
    layers: "none",
    start: NEW_ENGLAND,
    fit,
    label: "Map of the towns of New England",
    baseStyle: "chart",
    showTownMarks: true,
    selectedTown: selectedTownId,
    onSelectTown: selectTownFromMap,
    flyTo,
  });

  return (
    <div style={{ position: "absolute", inset: 0, overflow: "hidden" }}>
      <div ref={slot} style={{ position: "absolute", inset: 0 }} />
      <ChartControls
        towns={towns}
        failed={failed}
        showSignIn={!loading && !me}
        selectedTown={selectedTownId}
        showIntro={!selectedFeature}
        onSelectTown={selectTownFromSearch}
        onSelectRegion={selectRegion}
        bottomLeftSlot={
          isSuperAdmin ? (
            <button
              type="button"
              aria-pressed={includeHidden}
              onClick={() => {
                const next = !includeHidden;
                if (!next && selectedTown?.hidden) clearSelection();
                setIncludeHidden(next);
              }}
              className={`pointer-events-auto inline-flex min-h-11 items-center rounded-full px-4 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C8197C] ${
                includeHidden
                  ? "bg-[#0D1B1E] text-white shadow-md hover:bg-[#0D1B1E]/90"
                  : "tideline-glass-place text-[#0D1B1E] hover:text-[#A8146A]"
              }`}
            >
              Show hidden towns
            </button>
          ) : undefined
        }
      />
      {selectedTown && (
        <TownSheet
          town={selectedTown}
          harborData={harborData}
          loadingHarbor={loadingHarbor}
          onClose={clearSelection}
          onShowMoorings={openTown}
          superAdmin={isSuperAdmin}
          curationBusy={curationBusy}
          onAddToPierKeeper={(town) => {
            if (selectedFeature) setAddTarget({ feature: selectedFeature, town });
          }}
          onSetHidden={(town, hidden) => {
            void handleSetHidden(town, hidden);
          }}
        />
      )}
      {addTarget && (
        <AddTownDialog
          feature={addTarget.feature}
          town={addTarget.town}
          onClose={() => setAddTarget(null)}
          onCreated={(detail) => {
            setAddTarget(null);
            clearSelection();
            refreshTowns();
            navigate(`/console/municipalities/${detail.slug}`);
          }}
        />
      )}
    </div>
  );
}
