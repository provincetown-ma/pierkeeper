import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { TIDELINE_COLORS } from "./tokens";

export interface ChartSearchProps {
  towns: GeoJSON.FeatureCollection | null;
  onSelectTown: (feature: GeoJSON.Feature) => void;
  className?: string;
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
 * Search input and matching town list for the floating chart top bar.
 */
export function ChartSearch({ towns, onSelectTown, className }: ChartSearchProps) {
  const [query, setQuery] = useState("");
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const searchWrapRef = useRef<HTMLDivElement | null>(null);
  const listboxId = useId();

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
    <div ref={searchWrapRef} className={["static sm:relative", className].filter(Boolean).join(" ")}>
      <div className="flex min-h-10 items-center gap-2 rounded-full border border-tideline-line/80 bg-tideline-paper/75 px-3 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[#C8197C]">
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
          className="shrink-0 text-tideline-slate"
        >
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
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
          className="tideline-glass-place absolute inset-x-0 top-[calc(100%+0.5rem)] z-40 max-h-72 overflow-y-auto rounded-2xl p-1.5"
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
              const isHidden = feature.properties?.hidden === true;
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
                          : isHidden
                            ? {
                                backgroundColor: TIDELINE_COLORS.fog,
                                border: `1.5px solid ${TIDELINE_COLORS.muted}`,
                              }
                            : {
                                backgroundColor: TIDELINE_COLORS.paper,
                                border: `1.5px solid ${TIDELINE_COLORS.slate}`,
                              }
                      }
                    />
                    <span>{isActive ? "Runs on PierKeeper" : isHidden ? "Hidden" : "Listed harbor"}</span>
                  </span>
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
