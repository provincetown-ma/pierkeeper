import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import maplibregl from "maplibre-gl";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { money, paymentMethodLabel, periodLabel } from "../lib/format";
import { osmStyle } from "../map/basemap";
import { ChargeStatusBadge } from "../pages/MyApplications";
import { InvoicePayPanel } from "../invoice/InvoicePayPanel";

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
                      "Pay your harbormaster directly (check or cash); they'll mark it paid."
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

// RenewPanel lets the holder renew a renewable granted permit inside its renewal window.
export function RenewPanel({ view, brand, onRenewed }: { view: PermitView; brand: string; onRenewed: () => void }) {
  const flash = useFlash();
  const [renewing, setRenewing] = useState(false);
  const granted = view.phase === "granted";
  if (!granted || !view.renewable) return null;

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
    <div className="rounded-xl border bg-white p-5 mb-6 flex flex-wrap items-center justify-between gap-3">
      <div className="text-sm text-slate-600">
        {view.periodEnd ? `Expires ${view.periodEnd}.` : "No expiry."} Renewing extends your term;
        your harbormaster then assigns a new permit number.
      </div>
      <div className="flex flex-col items-end gap-1">
        <button
          onClick={() => void renew()}
          disabled={!view.renewableNow || renewing}
          className="rounded px-4 py-2 text-white text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed"
          style={{ background: brand }}
        >
          {renewing ? "Renewing…" : "Renew"}
        </button>
        {!view.renewableNow && (
          <span className="text-xs text-slate-400">
            {view.periodEnd ? "Renewal window closed" : "Renewal opens near expiry"}
          </span>
        )}
      </div>
    </div>
  );
}

// LocationMap is a small, non-interactive locator map with a single marker at the
// permit's location. MapLibre rendering is the jsdom carve-out (convention #17, manual smoke).
export function LocationMap({ lng, lat, color }: { lng: number; lat: number; color: string }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: osmStyle,
      center: [lng, lat],
      zoom: 15,
      interactive: false,
      attributionControl: false,
    });
    new maplibregl.Marker({ color }).setLngLat([lng, lat]).addTo(map);
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [lng, lat, color]);
  return <div ref={containerRef} className="rounded-xl border overflow-hidden" style={{ height: 240 }} />;
}


