import { useRef } from "react";
import { ContextLink } from "../tenant/ContextLink";
import { contextHref } from "../tenant/context";
import { useBottomSheetObstacle } from "../lib/cornerInset";
import type { MapData } from "../map/useMapData";
import { StateGlyph } from "./StateGlyph";

/**
 * Town metadata from GeoJSON town properties or a harbor selection.
 */
export interface TownSheetTown {
  geoid?: string;
  name: string;
  state?: string;
  suggestedSlug?: string;
  slug?: string;
  municipality?: string;
  color?: string;
  website?: string;
  hidden?: boolean;
  vhfChannel?: string;
  season?: string;
  description?: string;
  waitlistCount?: number;
}

/**
 * Harbor map payload read by TownSheet for mooring counts.
 * Compatible with MapData from web/src/map/useMapData.ts.
 */
export interface TownSheetHarborData {
  settings?: MapData["settings"];
  harbors?: unknown;
  moorings?: unknown;
  mooringFields?: unknown;
}

export interface TownSheetProps {
  town: TownSheetTown;
  harborData?: TownSheetHarborData | null;
  loadingHarbor?: boolean;
  onClose: () => void;
  onShowMoorings?: (slug: string) => void;
  canManage?: boolean;
  superAdmin?: boolean;
  curationBusy?: boolean;
  onAddToPierKeeper?: (town: TownSheetTown) => void;
  onSetHidden?: (town: TownSheetTown, hidden: boolean) => void;
  className?: string;
}

const PRIMARY_CTA_CLASS =
  "flex min-h-11 w-full items-center justify-center rounded-xl bg-tideline-magenta px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-tideline-magenta-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta motion-reduce:transition-none";

const SECONDARY_CTA_CLASS =
  "flex min-h-11 w-full items-center justify-center rounded-xl border border-tideline-line bg-tideline-paper/75 px-4 py-2.5 text-sm font-semibold text-tideline-abyss transition-colors hover:bg-tideline-paper focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta motion-reduce:transition-none";

/**
 * Return a normalized http or https URL string, or null for any other protocol.
 */
export function safeWebsiteUrl(raw?: string): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

interface MooringFeatureLike {
  properties?: {
    available?: unknown;
    status?: unknown;
  } | null;
}

function computeMooringCounts(harborData?: TownSheetHarborData | null): {
  total: number;
  open: number;
} {
  const collection = harborData?.moorings as { features?: unknown } | undefined;
  const features = Array.isArray(collection?.features)
    ? (collection.features as MooringFeatureLike[])
    : [];

  let open = 0;
  for (const feature of features) {
    const props = feature?.properties;
    const isAvailable =
      props?.available === true ||
      (typeof props?.status === "string" &&
        props.status.toLowerCase() === "available");
    if (isAvailable) open += 1;
  }

  return { total: features.length, open };
}

function formatTownMeta(state?: string, season?: string): string | null {
  const parts = [state?.trim(), season?.trim()].filter(
    (part): part is string => Boolean(part && part.length > 0),
  );
  return parts.length > 0 ? parts.join(" · ") : null;
}

/**
 * Depth 1 Clear glass sheet that summarizes an active or listed harbor on the chart.
 */
export function TownSheet({
  town,
  harborData,
  loadingHarbor = false,
  onClose,
  onShowMoorings,
  canManage = false,
  superAdmin = false,
  curationBusy = false,
  onAddToPierKeeper,
  onSetHidden,
  className,
}: TownSheetProps) {
  const sectionRef = useRef<HTMLElement | null>(null);
  useBottomSheetObstacle(sectionRef);
  const displayTitle = town.municipality?.trim() || town.name;
  const slug = town.slug?.trim() || "";
  const isActive = slug.length > 0;
  const townColor = town.color?.trim() || undefined;
  const metaLine = formatTownMeta(town.state, town.season);
  const vhfChannel = town.vhfChannel?.trim() || undefined;
  const description = town.description?.trim() || undefined;
  const websiteUrl = safeWebsiteUrl(town.website);

  const counts = computeMooringCounts(harborData);
  const formatCount = (value: number) =>
    loadingHarbor ? "—" : value.toLocaleString("en-US");
  const stats = [
    { label: "Moorings", value: formatCount(counts.total) },
    { label: "Open", value: formatCount(counts.open) },
    { label: "Waitlist", value: formatCount(town.waitlistCount ?? 0) },
  ];

  return (
    <section
      ref={sectionRef}
      role="region"
      aria-label={displayTitle}
      className={[
        "tideline-glass-place tideline-type pointer-events-auto absolute inset-x-3 bottom-3 z-20 max-h-[52dvh] overflow-y-auto rounded-2xl p-5 shadow-lg md:inset-x-auto md:top-20 md:left-3 md:right-auto md:bottom-auto md:max-h-[calc(100%-6rem)] md:w-96",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            {townColor && (
              <span
                aria-hidden="true"
                data-testid="town-color-swatch"
                className="inline-block h-2.5 w-2.5 shrink-0 rounded-full border border-tideline-abyss/15"
                style={{ backgroundColor: townColor }}
              />
            )}
            <h2 className="truncate text-base font-semibold text-tideline-abyss">
              {displayTitle}
            </h2>
          </div>
          {metaLine && (
            <p className="mt-0.5 text-xs font-medium text-tideline-slate">
              {metaLine}
            </p>
          )}
        </div>

        <button
          type="button"
          aria-label="Close town sheet"
          onClick={onClose}
          className="-mt-1 -mr-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-tideline-slate transition-colors hover:bg-tideline-paper/70 hover:text-tideline-abyss focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta motion-reduce:transition-none"
        >
          <svg
            aria-hidden="true"
            focusable="false"
            viewBox="0 0 20 20"
            className="h-4 w-4"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          >
            <path d="M5 5l10 10M15 5L5 15" />
          </svg>
        </button>
      </div>

      {isActive ? (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <StateGlyph state="held" size="sm" label="Runs on PierKeeper" />
            {vhfChannel && (
              <span className="tideline-mono inline-flex items-center rounded-full border border-tideline-line bg-tideline-paper/80 px-2.5 py-0.5 text-xs font-medium text-tideline-slate md:hidden">
                VHF Ch {vhfChannel}
              </span>
            )}
          </div>

          {description && (
            <p className="mt-2.5 text-[13.5px] leading-[1.45] text-tideline-slate">
              {description}
            </p>
          )}

          <dl
            aria-busy={loadingHarbor || undefined}
            className="mt-4 grid grid-cols-3 gap-2"
          >
            {stats.map((stat) => (
              <div
                key={stat.label}
                className="rounded-xl border border-tideline-line/80 bg-tideline-paper/65 px-3 py-2.5"
              >
                <dt className="text-xs font-medium text-tideline-slate">
                  {stat.label}
                </dt>
                <dd className="tideline-tabular mt-0.5 text-lg font-semibold leading-tight text-tideline-abyss">
                  {stat.value}
                </dd>
              </div>
            ))}
          </dl>
          {loadingHarbor && (
            <p role="status" className="sr-only">
              Loading harbor counts.
            </p>
          )}

          <div className="mt-4 flex flex-col gap-2">
            <ContextLink href={contextHref(slug, "/apply")} className={PRIMARY_CTA_CLASS}>
              Request a mooring
            </ContextLink>
            {onShowMoorings ? (
              <button
                type="button"
                onClick={() => onShowMoorings(slug)}
                className={SECONDARY_CTA_CLASS}
              >
                Show the moorings
              </button>
            ) : (
              <ContextLink href={contextHref(slug, "/")} className={SECONDARY_CTA_CLASS}>
                Show the moorings
              </ContextLink>
            )}
            {canManage && (
              <ContextLink
                href={contextHref(slug, "/console/permits?tab=queue")}
                className={SECONDARY_CTA_CLASS}
              >
                Manage {displayTitle}
              </ContextLink>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="mt-3">
            <StateGlyph
              state="open"
              size="sm"
              label={town.hidden ? "Hidden from Pierkeeper" : "Listed harbor"}
            />
          </div>

          {description && (
            <p className="mt-2.5 text-[13.5px] leading-[1.45] text-tideline-slate">
              {description}
            </p>
          )}

          <p className="mt-3 text-[13.5px] leading-[1.45] text-tideline-slate">
            {town.hidden
              ? "This town is hidden from the public map."
              : "This harbor is listed on the chart and does not run on PierKeeper yet."}
          </p>

          {websiteUrl && (
            <a
              href={websiteUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={`mt-4 ${SECONDARY_CTA_CLASS}`}
            >
              Visit town website
            </a>
          )}

          {superAdmin && (
            <div className="mt-4 flex flex-col gap-2 border-t border-tideline-line/80 pt-4">
              <button
                type="button"
                disabled={curationBusy}
                onClick={() => onAddToPierKeeper?.(town)}
                className={`${PRIMARY_CTA_CLASS} disabled:opacity-50`}
              >
                Add this to Pierkeeper
              </button>
              <button
                type="button"
                disabled={curationBusy || !town.geoid}
                onClick={() => onSetHidden?.(town, !town.hidden)}
                className={`${SECONDARY_CTA_CLASS} disabled:opacity-50`}
              >
                {town.hidden ? "Show in Pierkeeper" : "Hide from Pierkeeper"}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
