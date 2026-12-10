import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { depthUnitOf, formatDepth } from "../lib/depthUnits";
import { formatDay } from "../lib/format";
import { useMapData } from "../map/useMapData";
import { MOORING_STATUS_LABELS, mooringPhysicalStateLabel } from "../map/featureStyles";
import { DetailsCard, DetailsLayout } from "../tideline/DetailsLayout";
import { FactsBox, type FactsBoxContact, type FactsBoxFact } from "../tideline/FactsBox";
import { StateBannerGroup, type StateBannerItem } from "../tideline/StateBanner";
import { stateForDomainStatus, type TidelineState } from "../tideline/StateGlyph";

type Mooring = components["schemas"]["Mooring"];

function extractPointCoords(geom: Record<string, unknown> | undefined): { lng: number; lat: number } | null {
  if (!geom || geom.type !== "Point" || !Array.isArray(geom.coordinates)) return null;
  const [lng, lat] = geom.coordinates as unknown[];
  if (typeof lng !== "number" || typeof lat !== "number") return null;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  return { lng, lat };
}

function mooringStatusLabel(status: string): string {
  return status in MOORING_STATUS_LABELS
    ? MOORING_STATUS_LABELS[status as keyof typeof MOORING_STATUS_LABELS]
    : status || MOORING_STATUS_LABELS.default;
}

function mooringTidelineState(status: string): TidelineState {
  const mapped = stateForDomainStatus(status);
  if (mapped) return mapped;
  switch (status) {
    case "applied_for":
      return "asked_for";
    case "expired_reserved":
      return "in_grace";
    case "expired":
    case "derelict":
      return "lapses_soon";
    case "inactive":
    case "removed":
    default:
      return "open";
  }
}

function formatFieldValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "string") return value.trim() || "—";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "—";
  return JSON.stringify(value);
}

/**
 * MooringPage shows one mooring record in the Tideline Details layout for Admins.
 */
export default function MooringPage() {
  usePageTitle("Mooring");
  const { id = "" } = useParams<{ id: string }>();
  const flash = useFlash();
  const { data: mapData } = useMapData();
  const unit = depthUnitOf(mapData?.settings.depthUnit);

  const [mooring, setMooring] = useState<Mooring | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "missing" | "error">("loading");
  const loadVersion = useRef(0);
  const hasLoaded = useRef(false);

  const load = useCallback(async () => {
    const version = ++loadVersion.current;
    if (!id) {
      setState("missing");
      return;
    }
    const failed = (status?: number) => {
      if (status === 403 || status === 404) setState("missing");
      else if (hasLoaded.current) flash.error("Mooring details could not be refreshed.");
      else setState("error");
    };
    try {
      const res = await api.GET("/admin/moorings/{id}", {
        params: { path: { id } },
      });
      if (version !== loadVersion.current) return;
      if (!res.response.ok || !res.data) {
        failed(res.response.status);
        return;
      }
      setMooring(res.data);
      hasLoaded.current = true;
      setState("ready");
    } catch {
      if (version === loadVersion.current) failed();
    }
  }, [flash, id]);

  useEffect(() => {
    hasLoaded.current = false;
    setState("loading");
    setMooring(null);
    void load();
    return () => {
      ++loadVersion.current;
    };
  }, [load]);

  const backLink = { to: "/console/harbor", label: "Harbor settings" };

  if (state === "loading") {
    return (
      <DetailsLayout
        backLink={backLink}
        factsBox={
          <FactsBox
            ariaLabel="Mooring overview"
            status="loading"
            title="Mooring"
            loadingMessage="Loading mooring details…"
          />
        }
      />
    );
  }

  if (state === "missing") {
    return (
      <DetailsLayout
        backLink={backLink}
        factsBox={
          <FactsBox
            ariaLabel="Mooring overview"
            status="empty"
            title="Mooring"
            emptyMessage="We could not find this mooring."
          />
        }
      />
    );
  }

  if (state === "error" || !mooring) {
    return (
      <DetailsLayout
        backLink={backLink}
        factsBox={
          <FactsBox
            ariaLabel="Mooring overview"
            status="error"
            title="Mooring"
            errorMessage="Mooring details could not be loaded."
            retryLabel="Try again"
            onRetry={() => {
              setState("loading");
              void load();
            }}
          />
        }
      />
    );
  }

  const displayLabel = mooring.label?.trim() || "Mooring";
  const coords = extractPointCoords(mooring.geom);
  const coordsText = coords ? `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}` : "—";
  const radiusText =
    mooring.reservedRadiusM != null ? formatDepth(mooring.reservedRadiusM, unit) : "—";
  const statusLabel = mooringStatusLabel(mooring.status);
  const physicalLabel = mooringPhysicalStateLabel(mooring.physicalState) ?? "Unknown";
  const openMapTo = coords
    ? `/?lng=${encodeURIComponent(String(coords.lng))}&lat=${encodeURIComponent(String(coords.lat))}`
    : "/";

  const banners: StateBannerItem[] = [];
  if (mooring.removedAt) {
    banners.push({
      id: "removed-mooring",
      tone: "neutral",
      role: "note",
      ariaLabel: "Archived mooring",
      title: `Archived on ${formatDay(mooring.removedAt.slice(0, 10))}`,
      description: "This mooring is archived and does not show on active maps.",
    });
  }

  const facts: FactsBoxFact[] = [
    { key: "label", label: "Label:", value: displayLabel, mono: true },
    { key: "coordinates", label: "Coordinates:", value: coordsText, tabular: true },
    { key: "radius", label: "Reserved radius:", value: radiusText, tabular: true },
  ];

  const contacts: FactsBoxContact[] | undefined = mooring.ownerUserId
    ? [
        {
          key: "holder",
          label: "Holder",
          text: "View person record",
          kind: "link",
          to: `/console/users/${mooring.ownerUserId}`,
        },
      ]
    : undefined;

  const customFieldEntries = Object.entries(mooring.fieldValues ?? {});

  return (
    <DetailsLayout
      backLink={backLink}
      actions={
        <Link
          to={openMapTo}
          className="inline-flex min-h-11 items-center justify-center rounded-lg border border-transparent bg-tideline-magenta px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-tideline-magenta-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta motion-reduce:transition-none"
        >
          Open map
        </Link>
      }
      banner={<StateBannerGroup includeSupportBanner items={banners} />}
      factsBox={
        <FactsBox
          ariaLabel="Mooring overview"
          title={displayLabel}
          subtitle={mooring.useClass?.trim() || undefined}
          facts={facts}
          contacts={contacts}
          statusGlyphs={[
            {
              key: "status",
              state: mooringTidelineState(mooring.status),
              label: statusLabel,
            },
          ]}
        />
      }
      left={
        <DetailsCard title="Mooring details">
          <dl className="space-y-2.5 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <dt className="text-tideline-muted">Physical state</dt>
              <dd className="font-medium text-tideline-abyss">{physicalLabel}</dd>
            </div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <dt className="text-tideline-muted">Coordinates</dt>
              <dd className="tideline-tabular font-medium text-tideline-abyss">{coordsText}</dd>
            </div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <dt className="text-tideline-muted">Reserved radius</dt>
              <dd className="tideline-tabular font-medium text-tideline-abyss">{radiusText}</dd>
            </div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <dt className="text-tideline-muted">Rated capacity</dt>
              <dd className="tideline-tabular font-medium text-tideline-abyss">
                {mooring.ratedCapacityFt != null ? `${mooring.ratedCapacityFt} ft` : "—"}
              </dd>
            </div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <dt className="text-tideline-muted">Use class</dt>
              <dd className="font-medium text-tideline-abyss">{mooring.useClass?.trim() || "—"}</dd>
            </div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <dt className="text-tideline-muted">Season</dt>
              <dd className="font-medium text-tideline-abyss">{mooring.season?.trim() || "—"}</dd>
            </div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <dt className="text-tideline-muted">Transient use</dt>
              <dd className="font-medium text-tideline-abyss">
                {mooring.transientUse === true ? "Yes" : mooring.transientUse === false ? "No" : "—"}
              </dd>
            </div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <dt className="text-tideline-muted">Mooring ID</dt>
              <dd className="tideline-mono text-xs font-medium text-tideline-slate break-all">
                {mooring.id}
              </dd>
            </div>
          </dl>
        </DetailsCard>
      }
      right={
        <DetailsCard
          title="Custom fields"
          status={customFieldEntries.length === 0 ? "empty" : "ready"}
          emptyMessage="No custom fields recorded."
        >
          <dl className="space-y-2.5 text-sm">
            {customFieldEntries.map(([key, value]) => (
              <div key={key} className="flex flex-wrap items-baseline justify-between gap-2">
                <dt className="tideline-mono text-xs text-tideline-muted">{key}</dt>
                <dd className="font-medium text-tideline-abyss wrap-anywhere">
                  {formatFieldValue(value)}
                </dd>
              </div>
            ))}
          </dl>
        </DetailsCard>
      }
    />
  );
}
