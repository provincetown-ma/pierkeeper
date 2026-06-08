import { useEffect, useState } from "react";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { PageShell } from "../ui/PageShell";
import { Card } from "../ui/Card";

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

export default function AdminVessels() {
  usePageTitle("All vessels");
  const [vessels, setVessels] = useState<AdminVessel[] | null>(null);

  useEffect(() => {
    void api.GET("/admin/vessels").then(({ data }) => {
      setVessels((data as AdminVessel[]) ?? []);
    });
  }, []);

  return (
    <PageShell title="All vessels" backLink={{ to: "/", label: "Harbor" }} maxWidth="max-w-4xl">
      {vessels === null ? (
        <p className="text-sm text-slate-400">Loading…</p>
      ) : vessels.length === 0 ? (
        <p className="text-sm text-slate-400">No vessels.</p>
      ) : (
        <Card>
          <ul className="divide-y divide-slate-100">
            {vessels.map((v) => {
              const ref = permitRef(v);
              return (
                <li key={v.id} className="px-4 py-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-slate-800 truncate">{v.name}</span>
                        {v.commercial && (
                          <span className="inline-flex items-center rounded-full bg-amber-100 text-amber-800 text-xs font-medium px-2 py-0.5">
                            commercial
                          </span>
                        )}
                      </div>
                      <div className="text-sm text-slate-500 truncate">
                        {v.ownerName || v.ownerEmail}
                      </div>
                    </div>
                    <div className="shrink-0 text-right text-sm">
                      <div className="text-slate-700">{v.typeName}</div>
                      <div className="text-slate-400">{v.lengthFt} ft</div>
                    </div>
                  </div>
                  {ref && <div className="mt-1 text-xs text-slate-400">{ref}</div>}
                </li>
              );
            })}
          </ul>
        </Card>
      )}
    </PageShell>
  );
}
