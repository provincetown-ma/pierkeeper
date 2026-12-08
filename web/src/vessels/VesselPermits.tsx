import { useEffect, useState } from "react";
import { Link } from "react-router";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useAuth } from "../auth/AuthProvider";
import { useBrand } from "../auth/ui";
import { can, PERMISSION_RECORD_SALES } from "../auth/permissions";
import { Card } from "../ui/Card";
import { Button } from "../ui/Button";
import { StatusBadge, PermitStatusBadge } from "../pages/MyApplications";
import { formatPeriod, money } from "../lib/format";
import { parsePoint } from "../lib/geojson";
import { HarborMap } from "../map/HarborMap";
import { useMapData } from "../map/useMapData";
import type { VesselMode } from "./photoUrl";

type Record = components["schemas"]["VesselPermitRecord"];
type Location = components["schemas"]["PermitLocation"];

export function useVesselRecords(vesselId: string, mode: VesselMode) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; records: Record[]; error: boolean } | null>(null);
  const key = `${mode}:${vesselId}`;
  useEffect(() => {
    let current = true;
    const options = { params: { path: { id: vesselId } } };
    setResult(null);
    void (mode === "admin" ? api.GET("/admin/vessels/{id}/records", options) : api.GET("/vessels/{id}/records", options))
      .then(({ data, response }) => { if (current) setResult({ key, records: data ?? [], error: !response.ok || !data }); })
      .catch(() => { if (current) setResult({ key, records: [], error: true }); });
    return () => { current = false; };
  }, [key, vesselId, mode, attempt]);
  const selected = result?.key === key ? result : null;
  return { records: selected?.records ?? [], loading: !selected, error: !!selected?.error, retry: () => setAttempt((n) => n + 1) };
}

export function activeVesselRecords(records: Record[]) {
  const today = new Date().toISOString().slice(0, 10);
  return records.filter(({ record: r }) => r.phase === "granted" && r.status === "active"
    && (!r.periodStart || r.periodStart <= today) && (!r.periodEnd || r.periodEnd >= today));
}

export function vesselPermitSummary(records: Record[]): string {
  const active = activeVesselRecords(records);
  if (!active.length) return "No active permits";
  if (active.length > 1) return `${active.length} active permits`;
  const r = active[0].record;
  return `${r.permitTypeName}${r.permitNumber ? ` ${r.permitNumber}` : ""} · Active`;
}

export function vesselLocations(records: Record[]) {
  const locations = new Map<string, Location>();
  for (const { record: r } of activeVesselRecords(records)) {
    const l = r.location;
    const point = parsePoint(l?.point);
    if (l && l.kind !== "none" && point && Number.isFinite(point.lng) && Number.isFinite(point.lat)) {
      locations.set(`${l.kind}:${l.label}:${l.point}`, l);
    }
  }
  return [...locations.values()];
}

export function locationHref(location: Location): string | null {
  const point = parsePoint(location.point);
  if (!point || !Number.isFinite(point.lng) || !Number.isFinite(point.lat)) return null;
  return `/?lng=${point.lng}&lat=${point.lat}`;
}

export function VesselLocation({ location }: { location: Location }) {
  const { data } = useMapData();
  const brand = useBrand();
  const focus = parsePoint(location.point);
  const href = locationHref(location);
  if (!focus || !href) return null;
  return <div className="w-full min-w-0 space-y-2 xl:w-60">
    {data && <HarborMap size="thumb" data={data} brand={brand} focus={focus} />}
    <p className="text-sm text-slate-700">{location.label || "Permitted location"}</p>
    <Link className="text-sm underline" to={href}>Open map →</Link>
  </div>;
}

export function VesselPermits({ data, mode, vesselId, ownerMemberId, removed = false }: {
  data: ReturnType<typeof useVesselRecords>; mode: VesselMode; vesselId: string; ownerMemberId?: string | null; removed?: boolean;
}) {
  const { me } = useAuth();
  const mayIssue = mode === "admin" && can(me, PERMISSION_RECORD_SALES);
  const records = [...data.records].sort((a, b) => Number(activeVesselRecords([b]).length > 0) - Number(activeVesselRecords([a]).length > 0)
    || b.createdAt.localeCompare(a.createdAt) || a.key.localeCompare(b.key));
  return <section className="space-y-3" aria-labelledby="vessel-permits-heading">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 id="vessel-permits-heading" className="text-lg font-semibold text-slate-800">Permits</h2>
      {mayIssue && ownerMemberId && !removed && <Link className="text-sm underline" to={`/console/issue?customer=${encodeURIComponent(ownerMemberId)}&vessel=${encodeURIComponent(vesselId)}`}>Issue a permit</Link>}
    </div>
    <Card className="space-y-3 p-4">
      {mayIssue && (!ownerMemberId || removed) && <p className="text-sm text-slate-500">{removed ? "A removed vessel cannot receive a new permit." : "A known customer and owned vessel are required to issue a permit."}</p>}
      {data.loading ? <p className="text-sm text-slate-500">Loading permits…</p>
        : data.error ? <div className="space-y-2"><p className="text-sm text-slate-700">Permits could not be loaded.</p><Button variant="secondary" size="sm" onClick={data.retry}>Retry permits</Button></div>
        : !records.length ? <p className="text-sm text-slate-500">No permits or applications in this municipality.</p>
        : <ul className="space-y-4" aria-label="Vessel permits and applications">{records.map(({ key, record: r, paymentState }) => {
          const locationLink = r.location && locationHref(r.location);
          return <li key={key} className="min-w-0 space-y-1 wrap-anywhere">
            <Link className="font-medium text-slate-900 underline" to={`${mode === "admin" ? "/console" : ""}/permits/${key}`}>{r.permitTypeName} {r.permitNumber || r.reference || ""}</Link>
            <div>{r.phase === "granted" ? <PermitStatusBadge status={r.status} /> : <StatusBadge status={r.status} />}</div>
            {(r.periodStart || r.periodEnd) && <p className="text-sm text-slate-700">{formatPeriod(r.periodStart, r.periodEnd)}</p>}
            <p className="text-sm text-slate-600">{paymentState === "unbilled" ? "Not billed" : paymentState === "open" ? `${money(r.balanceCents)} due` : paymentState.charAt(0).toUpperCase() + paymentState.slice(1)}</p>
            {locationLink && <Link className="text-sm underline" to={locationLink}>{r.location?.label || "Open permitted location"}</Link>}
          </li>;
        })}</ul>}
    </Card>
  </section>;
}
