import { Link } from "react-router";
import { useBrand } from "../auth/ui";
import { useEffect, useState } from "react";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { PageShell } from "../ui/PageShell";
import { Card } from "../ui/Card";
import { RowLink } from "../ui/RowLink";
import { VesselAvatar } from "../vessels/VesselAvatar";
import { filterVessels } from "../vessels/filterVessels";
import { vesselPagePath } from "../vessels/photoUrl";

type AdminVessel = components["schemas"]["AdminVessel"];

// Surface the registration / town-permit identifiers the HM cares about when present.
function permitRef(v: AdminVessel): string | null {
  const fv = v.fieldValues as Record<string, unknown>;
  const reg = fv?.registration_number;
  const town = fv?.town_permit_number;
  const parts: string[] = [];
  if (typeof reg === "string" && reg) parts.push(`Reg ${reg}`);
  if (typeof town === "string" && town) parts.push(`Town permit ${town}`);
  return parts.length ? parts.join(" · ") : null;
}

/**
 * AdminVessels is the harbormaster's vessel index: every vessel used at this municipality,
 * removed ones included (a "Removed" badge), with a search box. Each row opens the admin
 * vessel page.
 */
export default function AdminVessels() {
  usePageTitle("All vessels");
  const brand = useBrand();
  const [vessels, setVessels] = useState<AdminVessel[] | null>(null);
  const [q, setQ] = useState("");

  useEffect(() => {
    void api.GET("/admin/vessels").then(({ data }) => {
      setVessels((data as AdminVessel[]) ?? []);
    });
  }, []);

  const shown = vessels ? filterVessels(vessels, q) : [];

  return (
    <PageShell title="All vessels" maxWidth="max-w-4xl">
      <div className="mt-4 space-y-4">
        <div className="flex justify-end">
          <Link to="/console/vessels/new" className="rounded-lg px-4 py-2 text-sm text-white font-medium" style={{ background: brand }}>Add vessel</Link>
        </div>
        <input
          type="search"
          aria-label="Search by boat, owner or registration"
          placeholder="Search by boat, owner or registration"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="w-full rounded-lg border px-3 py-2 outline-hidden focus:ring-2 focus:ring-slate-400"
        />
        {vessels === null ? (
          <p className="text-sm text-slate-400">Loading…</p>
        ) : vessels.length === 0 ? (
          <p className="text-sm text-slate-400">No vessels.</p>
        ) : shown.length === 0 ? (
          <p className="text-sm text-slate-400">No vessels match.</p>
        ) : (
          <Card>
            <ul className="divide-y divide-slate-100">
              {shown.map((v) => {
                const ref = permitRef(v);
                return (
                  <RowLink key={v.id} to={vesselPagePath("admin", v.id)}>
                    <div className="flex items-center gap-3">
                      <VesselAvatar vessel={v} mode="admin" size="sm" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-slate-800 truncate">{v.name || "(unnamed)"}</span>
                          {v.commercial && (
                            <span className="inline-flex items-center rounded-full bg-amber-100 text-amber-800 text-xs font-medium px-2 py-0.5">
                              commercial
                            </span>
                          )}
                          {v.removedAt && (
                            <span className="inline-flex items-center rounded-full bg-slate-200 text-slate-700 text-xs font-medium px-2 py-0.5">
                              Removed
                            </span>
                          )}
                        </div>
                        <div className="text-sm text-slate-500 truncate">{v.ownerName || v.ownerEmail || "Owner unknown"}</div>
                        {ref && <div className="text-xs text-slate-400">{ref}</div>}
                      </div>
                      <div className="shrink-0 text-right text-sm">
                        <div className="text-slate-700">{v.typeName}</div>
                        <div className="text-slate-400">{v.lengthFt} ft</div>
                      </div>
                    </div>
                  </RowLink>
                );
              })}
            </ul>
          </Card>
        )}
      </div>
    </PageShell>
  );
}
