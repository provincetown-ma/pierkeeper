import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Link } from "react-router";
import { PierKeeperMark } from "./PierKeeperMark";
import { TIDELINE_COLORS } from "./tokens";

export type ChartRegion = {
  id: string;
  label: string;
  center: [number, number];
  zoom: number;
};

/**
 * Named coastal regions on the New England public chart.
 */
export const NEW_ENGLAND_REGIONS: ChartRegion[] = [
  { id: "cape-cod", label: "Cape Cod", center: [-70.18, 41.78], zoom: 9.5 },
  { id: "north-shore", label: "North Shore", center: [-70.75, 42.58], zoom: 10 },
  { id: "south-coast", label: "South Coast", center: [-71.15, 41.62], zoom: 9.5 },
  { id: "buzzards-bay", label: "Buzzards Bay", center: [-70.75, 41.63], zoom: 10 },
  { id: "maine-coast", label: "Maine Coast", center: [-69.15, 43.95], zoom: 8.5 },
];

export interface ChartControlsProps {
  towns: GeoJSON.FeatureCollection | null;
  onSelectTown: (feature: GeoJSON.Feature) => void;
  onSelectRegion: (region: ChartRegion) => void;
  selectedTown?: string | null;
  showSignIn?: boolean;
  failed?: boolean;
  showIntro?: boolean;
  bottomLeftSlot?: ReactNode;
}

const MAX_RESULTS = 12;

function readProp(feature: GeoJSON.Feature, key: string): string {
  const value = feature.properties?.[key];
  return typeof value === "string" ? value.trim() : "";
}

function townPrimaryName(feature: GeoJSON.Feature): string {
  return readProp(feature, "name") || readProp(feature, "municipality") || readProp(feature, "slug") || "Harbor";
}

function townKey(feature: GeoJSON.Feature, index: number): string {
  return readProp(feature, "geoid") || readProp(feature, "slug") || `${townPrimaryName(feature)}-${index}`;
}

function matchesQuery(feature: GeoJSON.Feature, q: string): boolean {
  const name = readProp(feature, "name").toLowerCase();
  const municipality = readProp(feature, "municipality").toLowerCase();
  const state = readProp(feature, "state").toLowerCase();
  const slug = readProp(feature, "slug").toLowerCase();
  const combined = state && name ? `${name}, ${state}` : "";
  return (
    name.includes(q) ||
    municipality.includes(q) ||
    state.includes(q) ||
    slug.includes(q) ||
    combined.includes(q)
  );
}

/**
 * Depth 1 Clear glass overlay controls for the public chart of New England.
 */
export function ChartControls({
  towns,
  onSelectTown,
  onSelectRegion,
  selectedTown = null,
  showSignIn = false,
  failed = false,
  showIntro,
  bottomLeftSlot,
}: ChartControlsProps) {
  const [query, setQuery] = useState("");
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [introOpen, setIntroOpen] = useState(true);

  const searchWrapRef = useRef<HTMLDivElement | null>(null);
  const listboxId = useId();
  const introBodyId = useId();

  const trimmedQuery = query.trim().toLowerCase();
  const matches = useMemo(() => {
    if (!trimmedQuery || !towns?.features?.length) return [];
    const matched = towns.features.filter((feature) => matchesQuery(feature, trimmedQuery));
    matched.sort((a, b) => {
      const aName = townPrimaryName(a).toLowerCase();
      const bName = townPrimaryName(b).toLowerCase();
      const aPrefix = aName.startsWith(trimmedQuery) ? 0 : 1;
      const bPrefix = bName.startsWith(trimmedQuery) ? 0 : 1;
      if (aPrefix !== bPrefix) return aPrefix - bPrefix;
      const aActive = readProp(a, "slug") ? 0 : 1;
      const bActive = readProp(b, "slug") ? 0 : 1;
      if (aActive !== bActive) return aActive - bActive;
      return aName.localeCompare(bName);
    });
    return matched.slice(0, MAX_RESULTS);
  }, [towns, trimmedQuery]);

  const isDropdownOpen = dropdownOpen && trimmedQuery.length > 0;
  const shouldShowIntro = showIntro ?? !selectedTown;

  useEffect(() => {
    const onPointerDown = (ev: Event) => {
      if (!searchWrapRef.current?.contains(ev.target as Node)) {
        setDropdownOpen(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, []);

  const selectFeature = (feature: GeoJSON.Feature) => {
    onSelectTown(feature);
    setDropdownOpen(false);
    setActiveIndex(-1);
    setQuery("");
  };

  const handleKeyDown = (ev: KeyboardEvent<HTMLInputElement>) => {
    if (ev.key === "Escape") {
      setDropdownOpen(false);
      setActiveIndex(-1);
      return;
    }
    if (!trimmedQuery) return;
    if (ev.key === "ArrowDown") {
      ev.preventDefault();
      setDropdownOpen(true);
      if (matches.length === 0) return;
      setActiveIndex((prev) => (prev + 1) % matches.length);
      return;
    }
    if (ev.key === "ArrowUp") {
      ev.preventDefault();
      setDropdownOpen(true);
      if (matches.length === 0) return;
      setActiveIndex((prev) => (prev <= 0 ? matches.length - 1 : prev - 1));
      return;
    }
    if (ev.key === "Enter" && isDropdownOpen && matches.length > 0) {
      ev.preventDefault();
      const idx = activeIndex >= 0 && activeIndex < matches.length ? activeIndex : 0;
      selectFeature(matches[idx]);
    }
  };

  const activeOptionId =
    isDropdownOpen && activeIndex >= 0 && matches[activeIndex]
      ? `${listboxId}-opt-${activeIndex}`
      : undefined;

  return (
    <div className="tideline-type pointer-events-none absolute inset-0 z-10">
      {/* Top overlay: floating search pill on the left, optional Sign in link on the right. */}
      <div className="pointer-events-none absolute top-4 left-4 right-14 z-20 flex flex-wrap items-start justify-between gap-3">
        <div ref={searchWrapRef} className="pointer-events-auto relative w-full max-w-md flex-1 basis-64">
          <div className="tideline-glass-place flex min-h-12 items-center gap-2.5 rounded-full px-3.5 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[#C8197C]">
            <PierKeeperMark markClassName="h-7 w-7 shrink-0" />
            <input
              type="search"
              value={query}
              onChange={(ev) => {
                const next = ev.target.value;
                setQuery(next);
                setDropdownOpen(next.trim().length > 0);
                setActiveIndex(-1);
              }}
              onFocus={() => {
                if (trimmedQuery.length > 0) setDropdownOpen(true);
              }}
              onKeyDown={handleKeyDown}
              role="combobox"
              aria-label="Search harbors, towns, or moorings"
              aria-expanded={isDropdownOpen}
              aria-controls={listboxId}
              aria-autocomplete="list"
              aria-activedescendant={activeOptionId}
              placeholder="Search a harbor, town, or mooring"
              className="min-w-0 flex-1 bg-transparent text-sm text-[#0D1B1E] placeholder:text-[#3F5157]/80 focus:outline-none"
            />
          </div>

          {isDropdownOpen && (
            <div
              id={listboxId}
              role="listbox"
              aria-label="Matching harbors and towns"
              className="tideline-glass-place absolute top-14 left-0 right-0 max-h-72 overflow-y-auto rounded-2xl p-1.5"
            >
              {matches.length === 0 ? (
                <p className="px-3 py-2.5 text-sm text-[#3F5157]">
                  No harbors or towns match that search.
                </p>
              ) : (
                matches.map((feature, index) => {
                  const name = townPrimaryName(feature);
                  const state = readProp(feature, "state");
                  const municipality = readProp(feature, "municipality");
                  const isActive = Boolean(readProp(feature, "slug"));
                  const selected = index === activeIndex;
                  const sublabel =
                    municipality && municipality !== name
                      ? `${municipality}${state ? `, ${state}` : ""}`
                      : state;

                  return (
                    <button
                      key={townKey(feature, index)}
                      id={`${listboxId}-opt-${index}`}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => selectFeature(feature)}
                      className={`flex min-h-11 w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C8197C] ${
                        selected ? "bg-[#0D1B1E]/10" : "hover:bg-[#0D1B1E]/6"
                      }`}
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-medium text-[#0D1B1E]">
                          {name}
                        </span>
                        {sublabel && (
                          <span className="block truncate text-xs text-[#3F5157]">
                            {sublabel}
                          </span>
                        )}
                      </span>
                      <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-[#3F5157]">
                        <span
                          aria-hidden="true"
                          className="inline-block h-2.5 w-2.5 rounded-full"
                          style={
                            isActive
                              ? { backgroundColor: TIDELINE_COLORS.abyss }
                              : {
                                  backgroundColor: TIDELINE_COLORS.paper,
                                  border: `1.5px solid ${TIDELINE_COLORS.slate}`,
                                }
                          }
                        />
                        <span>{isActive ? "Runs on PierKeeper" : "Listed harbor"}</span>
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          )}
        </div>

        {showSignIn && (
          <Link
            to="/login"
            className="tideline-glass-place pointer-events-auto inline-flex min-h-11 shrink-0 items-center rounded-full px-4 text-sm font-semibold text-[#0D1B1E] hover:text-[#A8146A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C8197C]"
          >
            Sign in
          </Link>
        )}
      </div>

      {/* Compact intro panel under the search pill when no town is selected. */}
      {shouldShowIntro && (
        <section
          aria-label="New England overview"
          className="tideline-glass-place pointer-events-auto absolute top-20 left-4 z-10 w-80 max-w-[calc(100vw-4.5rem)] rounded-2xl p-4"
        >
          <div className="flex items-start justify-between gap-2">
            <h1 className="text-base font-semibold tracking-tight text-[#0D1B1E]">
              Towns of New England
            </h1>
            <button
              type="button"
              aria-expanded={introOpen}
              aria-controls={introBodyId}
              aria-label={introOpen ? "Hide region overview" : "Show region overview"}
              onClick={() => setIntroOpen((open) => !open)}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#3F5157] hover:bg-[#0D1B1E]/8 hover:text-[#0D1B1E] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C8197C]"
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className={`transition-transform ${introOpen ? "" : "-rotate-90"}`}
              >
                <polyline points="6 9 12 15 18 9" />
              </svg>
            </button>
          </div>

          {introOpen && (
            <div id={introBodyId}>
              <p className="mt-1.5 text-[13.5px] leading-[1.45] text-[#3F5157]">
                Municipal harbors and moorings across New England
              </p>

              {failed && (
                <p role="alert" className="mt-2 text-sm font-medium text-[#A8146A]">
                  Could not load the towns. Reload the page to try again.
                </p>
              )}

              <div
                className="mt-3 flex flex-wrap gap-1.5"
                role="group"
                aria-label="Jump to region"
              >
                {NEW_ENGLAND_REGIONS.map((region) => (
                  <button
                    key={region.id}
                    type="button"
                    onClick={() => onSelectRegion(region)}
                    className="min-h-8 rounded-full border border-[#0D1B1E]/15 bg-[#FBFCFB]/65 px-3 py-1 text-xs font-medium text-[#0D1B1E] hover:bg-[#FBFCFB]/95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C8197C]"
                  >
                    {region.label}
                  </button>
                ))}
              </div>

              <div className="mt-3">
                <Link
                  to="/towns"
                  className="inline-flex items-center text-sm font-medium text-[#0D1B1E] underline decoration-[#3F5157]/45 underline-offset-2 hover:text-[#A8146A] hover:decoration-[#A8146A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C8197C]"
                >
                  List of municipalities
                </Link>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Bottom-left chart legend and optional visitor action, keeping the bottom-right clear for Feedback. */}
      <div className="pointer-events-none absolute bottom-6 left-4 z-10 flex max-w-[calc(100vw-2rem)] flex-col-reverse items-start gap-2 md:flex-row md:items-center md:gap-2.5">
        <div
          role="region"
          aria-label="Chart legend"
          className="tideline-glass-place pointer-events-auto flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-2xl px-3.5 py-2 text-xs font-medium text-[#0D1B1E]"
        >
          <span className="inline-flex items-center gap-2">
            <span
              aria-hidden="true"
              className="inline-block h-3 w-3 rounded-full ring-2 ring-[#FBFCFB]"
              style={{ backgroundColor: TIDELINE_COLORS.abyss }}
            />
            <span>Runs on PierKeeper</span>
          </span>
          <span className="inline-flex items-center gap-2">
            <span
              aria-hidden="true"
              className="inline-block h-2.5 w-2.5 rounded-full border-[1.5px]"
              style={{
                backgroundColor: TIDELINE_COLORS.paper,
                borderColor: TIDELINE_COLORS.slate,
              }}
            />
            <span>Listed harbor</span>
          </span>
          {selectedTown && (
            <span className="inline-flex items-center gap-2">
              <span
                aria-hidden="true"
                className="inline-block h-3 w-3 rounded-full ring-2 ring-white shadow-[0_0_0_4px_rgba(200,25,124,0.24)]"
                style={{ backgroundColor: TIDELINE_COLORS.magenta }}
              />
              <span>Selected</span>
            </span>
          )}
        </div>
        {bottomLeftSlot}
      </div>
    </div>
  );
}
