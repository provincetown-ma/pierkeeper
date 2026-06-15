import { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { money } from "../lib/format";
import { PageShell } from "../ui/PageShell";
import { PermitStatusBadge, ChargeStatusBadge } from "./MyApplications";

type PermitDetail = components["schemas"]["PermitDetail"];
type Charge = components["schemas"]["Charge"];
type PermitField = components["schemas"]["PermitField"];

const PERIOD_LABEL: Record<string, string> = {
  one_time: "one-time",
  daily: "per day",
  weekly: "per week",
  monthly: "per month",
  seasonal: "per season",
  annual: "per year",
};

export default function MyPermit() {
  usePageTitle("Permit");
  const brand = useBrand();
  const { id } = useParams<{ id: string }>();

  const [permit, setPermit] = useState<PermitDetail | null>(null);
  const [charges, setCharges] = useState<Charge[]>([]);
  const [fieldLabels, setFieldLabels] = useState<Map<string, string>>(new Map());
  const [loaded, setLoaded] = useState(false);
  const [notFound, setNotFound] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    const [permitRes, chargesRes, typesRes] = await Promise.all([
      api.GET("/permits/{id}", { params: { path: { id } } }),
      api.GET("/charges/mine"),
      api.GET("/apply/permit-types"),
    ]);
    if (!permitRes.response.ok || !permitRes.data) {
      setNotFound(true);
      setLoaded(true);
      return;
    }
    setPermit(permitRes.data);
    // Filter the holder's charges to this permit only.
    const all = (chargesRes.data?.charges ?? []) as Charge[];
    setCharges(all.filter((c) => c.permitId === id));
    // Resolve custom field labels from the public permit-type catalog (fields are globally
    // unique by id; unresolved ids fall back to the raw key).
    const m = new Map<string, string>();
    for (const pt of typesRes.data ?? []) {
      for (const f of (pt.fields ?? []) as PermitField[]) {
        if (f.id) m.set(f.id, f.label);
      }
    }
    setFieldLabels(m);
    setLoaded(true);
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const back = { to: "/applications", label: "My permits & applications" };

  if (!loaded) {
    return (
      <PageShell title="Permit" backLink={back}>
        <p className="text-slate-400">Loading…</p>
      </PageShell>
    );
  }

  if (notFound || !permit) {
    return (
      <PageShell title="Permit not found" backLink={back}>
        <p className="text-slate-500">We couldn't find that permit, or it isn't one of yours.</p>
      </PageShell>
    );
  }

  const fieldEntries = Object.entries(permit.fieldValues ?? {}).filter(
    ([, v]) => v !== null && v !== undefined && v !== "",
  );
  const balanceCents = charges
    .filter((c) => c.status === "owed")
    .reduce((sum, c) => sum + c.amountCents, 0);
  const period =
    permit.periodStart || permit.periodEnd
      ? `${permit.periodStart ?? "—"} → ${permit.periodEnd ?? "No expiry"}`
      : "No expiry";
  const vesselParts = [
    permit.vesselName,
    permit.vesselType,
    permit.vesselLoaFt != null ? `${permit.vesselLoaFt} ft` : undefined,
  ].filter(Boolean);

  return (
    <PageShell title="Permit" subtitle={permit.permitTypeName} backLink={back}>
      {/* Prominent permit number header. */}
      <div className="rounded-xl border bg-white p-5 mb-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-400">Permit number</div>
            {permit.permitNumber ? (
              <div className="text-3xl font-bold" style={{ color: brand }}>
                #{permit.permitNumber}
              </div>
            ) : (
              <div className="text-2xl font-semibold text-slate-400">Permit # pending</div>
            )}
          </div>
          <div className="flex items-center gap-2">
            {permit.conditional && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                Conditional
              </span>
            )}
            <PermitStatusBadge status={permit.status} />
          </div>
        </div>
        {permit.conditional && (
          <p className="mt-3 text-sm text-amber-800">
            Granted on the condition that you finish your applicant profile. It clears automatically once you complete it.
          </p>
        )}
      </div>

      <section className="rounded-xl border bg-white divide-y mb-6">
        <Row label="Permit type" value={permit.permitTypeName} />
        <Row label="Period" value={period} />
        {vesselParts.length > 0 && <Row label="Vessel" value={vesselParts.join(" · ")} />}
        {permit.spotLabel && <Row label="Spot" value={permit.spotLabel} />}
        {permit.mooringId && <Row label="Mooring" value={permit.mooringId} />}
        {fieldEntries.map(([key, value]) => (
          <Row key={key} label={fieldLabels.get(key) ?? key} value={String(value)} />
        ))}
      </section>

      <section>
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 mb-2">Cost</h2>
        <div className="rounded-xl border bg-white">
          <div className="flex items-baseline justify-between px-4 py-3 border-b">
            <span className="text-sm font-medium text-slate-600">
              {balanceCents > 0 ? "Balance due" : "Balance"}
            </span>
            <span className="text-xl font-bold" style={{ color: balanceCents > 0 ? "#b45309" : "#15803d" }}>
              {balanceCents > 0 ? money(balanceCents) : "Paid up — $0.00"}
            </span>
          </div>
          {/* The type's headline price, for context even before a charge is recorded. */}
          {permit.priceCents != null && permit.priceCents > 0 && (
            <div className="px-4 py-2 text-xs text-slate-500 border-b">
              {permit.permitTypeName}: {money(permit.priceCents)}
              {permit.billingPeriod ? ` ${PERIOD_LABEL[permit.billingPeriod] ?? permit.billingPeriod}` : ""}
            </div>
          )}
          {charges.length === 0 ? (
            <p className="px-4 py-3 text-slate-500">No charges for this permit.</p>
          ) : (
            <ul className="divide-y">
              {charges.map((c) => (
                <li key={c.id} className="px-4 py-3">
                  <div className="flex items-center justify-between gap-3">
                    <span
                      className={`font-medium ${c.status === "void" ? "text-slate-400 line-through" : "text-slate-800"}`}
                    >
                      {c.description}
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className={`text-slate-700 ${c.status === "void" ? "line-through text-slate-400" : ""}`}>
                        {money(c.amountCents)}
                      </span>
                      <ChargeStatusBadge status={c.status} />
                    </div>
                  </div>
                  {c.status === "owed" && (
                    <div className="mt-1 text-xs text-slate-500">
                      Pay your harbormaster directly (check or cash); they'll mark it paid.
                    </div>
                  )}
                  {c.status === "paid" && (c.method || c.paidAt) && (
                    <div className="mt-1 text-xs text-slate-500">
                      Paid{c.method ? ` by ${c.method}` : ""}
                      {c.paidAt ? ` on ${new Date(c.paidAt).toLocaleDateString()}` : ""}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </PageShell>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 px-4 py-3">
      <span className="text-sm text-slate-500">{label}</span>
      <span className="text-sm font-medium text-slate-800 text-right">{value}</span>
    </div>
  );
}
