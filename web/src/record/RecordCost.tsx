import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { formatDay, money, paymentMethodLabel, periodLabel } from "../lib/format";
import { HarborMap } from "../map/HarborMap";
import type { MapData } from "../map/useMapData";
import { ChargeStatusBadge } from "../pages/MyApplications";
import { InvoicePayPanel } from "../invoice/InvoicePayPanel";
import { StateGlyph } from "../tideline/StateGlyph";

type PermitView = components["schemas"]["PermitView"];
type Charge = components["schemas"]["Charge"];

// The personal parts of a permit record: what the holder owes and pays (RecordCost), the
// renewal (RenewPanel) and a small map of where the permit is (LocationMap). The admin view
// shows the money through RecordPermitPanel instead, with the harbormaster's actions.

type PayState = "unbilled" | "open" | "paid" | "refunded" | "void";

// What a zero balance MEANS. Four of these five states show $0.00 and only one of them is
// "paid" — which is why the page must read paymentState and never the balance alone.
const BALANCE_LABEL: Record<PayState, string> = {
  open: "Balance due",
  paid: "Balance",
  refunded: "Refunded",
  void: "Cancelled",
  unbilled: "Nothing due yet",
};
const BALANCE_VALUE: Record<PayState, string> = {
  open: "$0.00",
  paid: "Paid up — $0.00",
  refunded: "Refunded in full",
  void: "$0.00",
  unbilled: "$0.00",
};
const BALANCE_COLOR: Record<PayState, string> = {
  open: "#b45309", // amber: money is owed
  paid: "#15803d", // green: settled
  refunded: "#475569",
  void: "#475569",
  unbilled: "#475569",
};

// RecordCost is what the permit costs and what the holder has paid, owes, or had refunded.
export function RecordCost({ view, brand, onPaid }: { view: PermitView; brand: string; onPaid?: () => void | Promise<void> }) {
  const location = useLocation();
  // Every invoice with money owed on this permit. The list is kept once a panel opens, so a
  // payment's result stays on screen after the reload clears the balance.
  const owedNow = [...new Set((view.charges ?? []).filter((c) => c.status === "owed" && c.invoiceId).map((c) => c.invoiceId as string))];
  const [owedInvoices, setOwedInvoices] = useState<string[]>(owedNow);
  const owedKey = owedNow.join(",");
  useEffect(() => {
    setOwedInvoices((cur) => [...new Set([...cur, ...(owedKey ? owedKey.split(",") : [])])]);
  }, [owedKey]);
  const granted = view.phase === "granted";
  const charges = view.charges ?? [];
  // Fall back to "unbilled" only when the server sent no state: a record with no charges
  // has not been paid, which is the safe reading if the field is ever missing.
  const payState: PayState = (view.paymentState as PayState | undefined) ?? "unbilled";
  return (
    <section className="mb-6">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500 mb-2">Cost</h2>
      <div className="rounded-xl border bg-white">
        {/* What this permit costs. The server computes it: on a per-foot type priceCents is
            the RATE, so rendering it here showed a 90 ft boat "$8.00" for a $720 permit.
            Charges (below) are raised at grant. */}
        {view.estimatedFeeCents != null && view.estimatedFeeCents > 0 && (
          <div className="flex items-baseline justify-between px-4 py-3 border-b">
            <span className="text-sm font-medium text-slate-600">{granted ? "Permit fee" : "Estimated cost"}</span>
            <span className="text-right">
              <span className="block text-sm font-semibold text-slate-800">
                {money(view.estimatedFeeCents)}
                {view.billingPeriod ? ` / ${periodLabel(view.billingPeriod)}` : ""}
              </span>
              {view.pricingMode === "per_foot" && view.priceCents != null && (
                <span className="block text-xs text-slate-500">
                  {money(view.priceCents)} per foot
                  {view.vesselLoaFt != null ? ` × ${view.vesselLoaFt} ft` : ""}
                  {view.minimumChargeCents != null && view.minimumChargeCents > 0
                    ? ` · minimum ${money(view.minimumChargeCents)}`
                    : ""}
                </span>
              )}
            </span>
          </div>
        )}
        <div className="flex items-baseline justify-between px-4 py-3 border-b">
          <span className="text-sm font-medium text-slate-600">
            {/* Driven by paymentState, NOT by the balance. A refunded fee and a fee that
                was never raised both leave a zero balance, and neither has been paid.
                The server derives the state with the same precedence the invoice uses. */}
            {BALANCE_LABEL[payState]}
          </span>
          <span className="text-xl font-bold" style={{ color: BALANCE_COLOR[payState] }}>
            {payState === "open" && view.balanceCents > 0 ? money(view.balanceCents) : BALANCE_VALUE[payState]}
          </span>
        </div>
        {charges.length === 0 ? (
          <p className="px-4 py-3 text-slate-500">
            {granted
              ? "No charges for this permit."
              : "The harbormaster raises this fee when your application is approved. There is nothing to pay yet."}
          </p>
        ) : (
          <ul className="divide-y">
            {charges.map((c: Charge) => (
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
                    {c.invoiceId ? (
                      <>
                        Pay it below, or{" "}
                        {/* The invoice offers a way back to this permit. */}
                        <Link
                          to={`/invoices/${c.invoiceId}`}
                          state={{ from: location.pathname + location.search }}
                          className="font-medium underline"
                          style={{ color: brand }}
                        >
                          open the invoice
                        </Link>
                        .
                      </>
                    ) : (
                      "Pay your harbormaster directly (check or cash)."
                    )}
                  </div>
                )}
                {c.status === "paid" && (c.method || c.paidAt) && (
                  <div className="mt-1 text-xs text-slate-500">
                    Paid{c.method ? ` by ${paymentMethodLabel(c.method, c.cardBrand, c.cardLast4)}` : ""}
                    {c.paidAt ? ` on ${new Date(c.paidAt).toLocaleDateString()}` : ""}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {/* Pay in place: one panel per invoice that still has money owed on this permit. */}
        {owedInvoices.length > 0 && (
          <div className="space-y-3 border-t p-4">
            {owedInvoices.map((id) => (
              <InvoicePayPanel key={id} invoiceId={id} returnTo={location.pathname + location.search} onChanged={onPaid} />
            ))}
          </div>
        )}
      </div>
    </section>

  );
}

const RENEWAL_LEAD_DAYS = 30;

function parseISODay(day?: string | null): Date | null {
  if (!day) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function addDaysISO(day: string, days: number): string | null {
  const d = parseISODay(day);
  if (!d) return null;
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
}

// RenewPanel lets the holder renew a renewable granted permit inside its renewal window.
export function RenewPanel({ view, brand: _brand, onRenewed }: { view: PermitView; brand?: string; onRenewed: () => void }) {
  const flash = useFlash();
  const [renewing, setRenewing] = useState(false);
  const granted = view.phase === "granted";
  if (!granted || !view.renewable) return null;

  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const endDate = parseISODay(view.periodEnd);
  const graceDays = view.renewalGraceDays ?? 0;
  const graceEndDate = endDate ? new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate() + graceDays) : null;
  const graceEndISO = view.periodEnd && graceDays > 0 ? addDaysISO(view.periodEnd, graceDays) : null;
  const daysUntilExpiry = endDate ? Math.round((endDate.getTime() - today.getTime()) / 86_400_000) : null;

  const isInGrace =
    view.status === "active" &&
    !!view.renewableNow &&
    !!endDate &&
    !!graceEndDate &&
    today > endDate &&
    today <= graceEndDate;
  const isLapsesSoon =
    view.status === "active" &&
    !!view.renewableNow &&
    daysUntilExpiry !== null &&
    daysUntilExpiry >= 0 &&
    daysUntilExpiry <= RENEWAL_LEAD_DAYS;
  const isActionable = isInGrace || isLapsesSoon;

  async function renew() {
    if (!view.permitId) return;
    setRenewing(true);
    await apiCall(() => api.POST("/permits/{id}/renew", { params: { path: { id: view.permitId as string } } }), {
      flash,
      success: "Renewed — your harbormaster will assign your new permit number.",
      errors: { 409: "This permit can't be renewed right now (the renewal window is closed)." },
      onSuccess: onRenewed,
    });
    setRenewing(false);
  }

  return (
    <section
      aria-label="Permit renewal"
      className={`rounded-xl border border-tideline-line bg-tideline-paper p-5 mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between ${
        isActionable ? "border-l-[3px] border-l-tideline-magenta" : ""
      }`}
    >
      <div className="min-w-0 space-y-1.5 text-sm text-tideline-slate">
        {isInGrace && <StateGlyph state="in_grace" label="In grace" size="sm" />}
        {isLapsesSoon && <StateGlyph state="lapses_soon" label="Lapses soon" size="sm" />}
        <p>
          {view.periodEnd ? (
            isInGrace ? (
              <>
                Expired{" "}
                <span className="tideline-tabular font-medium text-tideline-abyss">{formatDay(view.periodEnd)}</span>.{" "}
                {graceEndISO && (
                  <>
                    Grace period ends{" "}
                    <span className="tideline-tabular font-medium text-tideline-abyss">{formatDay(graceEndISO)}</span>.{" "}
                  </>
                )}
                Renew now to keep your permit; your harbormaster then assigns a new permit number.
              </>
            ) : (
              <>
                {endDate && today > endDate ? "Expired " : "Expires "}
                <span className="tideline-tabular font-medium text-tideline-abyss">{formatDay(view.periodEnd)}</span>.{" "}
                Renewing extends your term; your harbormaster then assigns a new permit number.
              </>
            )
          ) : (
            "No expiry. Renewing extends your term; your harbormaster then assigns a new permit number."
          )}
        </p>
      </div>
      <div className="flex flex-col items-stretch sm:items-end gap-1 shrink-0">
        <button
          type="button"
          onClick={() => void renew()}
          disabled={!view.renewableNow || renewing}
          className="min-h-11 rounded-lg bg-tideline-magenta px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-tideline-magenta-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {renewing ? "Renewing…" : "Renew"}
        </button>
        {!view.renewableNow && (
          <span className="text-xs text-tideline-slate">
            {view.periodEnd ? "Renewal window closed" : "Renewal opens near expiry"}
          </span>
        )}
      </div>
    </section>
  );
}

// LocationMap is the small locator on a permit page: the harbor (its boundaries, mooring fields,
// restricted areas and moorings) with the record's location as a fixed pin. It cannot be moved
// or clicked (HarborMap size "thumb"). MapLibre rendering is the jsdom carve-out (convention #17).
export function LocationMap({ lng, lat, brand, data }: { lng: number; lat: number; brand: string; data: MapData | null }) {
  return <HarborMap size="thumb" data={data} brand={brand} focus={{ lng, lat }} pin={{ lng, lat, draggable: false }} label="Location map" />;
}
