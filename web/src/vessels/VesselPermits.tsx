import { useEffect, useState } from "react";
import { Link } from "react-router";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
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
