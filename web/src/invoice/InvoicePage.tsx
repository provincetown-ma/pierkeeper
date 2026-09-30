import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { dollarsToCents, money, paymentMethodLabel } from "../lib/format";
import { PageShell } from "../ui/PageShell";
import { Button } from "../ui/Button";
import { useFlash } from "../flash/FlashProvider";
import { InvoicePayment } from "../ui/InvoicePayment";
import { PaymentMethodChooser, type PaymentMethod } from "../ui/PaymentMethodChooser";
import { serverMessage } from "../lib/apiCall";
import { ChargeStatusBadge } from "../pages/MyApplications";
import { Card } from "../ui/Card";
import { InvoiceStatusBadge } from "./InvoiceStatusBadge";
import { InvoiceAdminActions } from "./InvoiceAdminActions";
import { CheckoutResult } from "../ui/CheckoutResult";
import { useCheckoutStatus } from "../lib/useCheckoutStatus";
import { backLabel, fromState } from "../lib/checkoutReturn";
import { useAuth } from "../auth/AuthProvider";
import { actionItemsChanged } from "../nav/useActionItems";

type Invoice = components["schemas"]["Invoice"];

// InvoicePage is THE page for one invoice, in two contexts; the URL decides which (convention #20):
//   personal (/invoices/:id)       — the holder's own invoice: pay online (card or bank, whole
//                                    or part) or read how to pay in person.
//   admin    (/admin/invoices/:id) — the same invoice with the harbormaster's actions (record a
//                                    payment, void, resend, refund) and no payment controls,
//                                    even on the admin's own invoice.
// In the personal view an admin who is not the holder sees a notice with a link to the admin
// view, never the invoice.
export default function InvoicePage({ mode }: { mode: "personal" | "admin" }) {
  const asAdmin = mode === "admin";
  usePageTitle("Invoice");
  const { id } = useParams<{ id: string }>();
  const activeInvoiceId = useRef(id);
  activeInvoiceId.current = id;
  const brand = useBrand();
  const flash = useFlash();
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [paying, setPaying] = useState(false);
  const [checkout, setCheckout] = useState<components["schemas"]["CheckoutStart"] | null>(null);
  // Part-payment: a fisherman may pay the permit off in parts. Blank = the whole balance.
  const [partOpen, setPartOpen] = useState(false);
  const [partDollars, setPartDollars] = useState("");
  // The payer chooses card or bank, with each fee shown, before the Stripe form opens.
  // choosing holds the amount being priced (undefined = the whole balance).
  const [choosing, setChoosing] = useState<{ amountCents?: number } | null>(null);
  const [method, setMethod] = useState<PaymentMethod | undefined>(undefined);
  // The page the payer came from (the permit page, My permits), passed as link state.
  const location = useLocation();
  const from = fromState(location.state);
  // A payment made in the page: the result shows here until the payer dismisses it.
  const [resultSession, setResultSession] = useState<string | null>(null);
  const result = useCheckoutStatus(resultSession);
  const { me } = useAuth();
  const isAdminHere = !!me && (me.role === "admin" || me.isPlatformAdmin);
  const othersInvoice =
    !asAdmin && !!invoice && isAdminHere && !!invoice.holderEmail && invoice.holderEmail !== me?.email;

  useEffect(() => {
    if (!id) return;
    let active = true;
    setCheckout(null);
    setChoosing(null);
    setMethod(undefined);
    setResultSession(null);
    setLoaded(false);
    setNotFound(false);
    void api.GET("/invoices/{id}", { params: { path: { id } } }).then(({ data, response }) => {
      if (!active) return;
      if (!response.ok || !data) {
        setNotFound(true);
      } else {
        setInvoice(data);
      }
      setLoaded(true);
    });
    return () => { active = false; };
  }, [id]);

  // A quiet reload: keeps the page on screen and shows the new payment and balance.
  const refresh = useCallback(async () => {
    if (!id) return;
    const { data, response } = await api.GET("/invoices/{id}", { params: { path: { id } } });
    if (activeInvoiceId.current === id && response.ok && data) {
      setInvoice(data);
      actionItemsChanged(); // a payment may have cleared "Pay $X" from the bell
    }
  }, [id]);

  // Reload the invoice once the payment result is known.
  const outcome = result.outcome;
  useEffect(() => {
    if (outcome === "idle" || outcome === "checking") return;
    void refresh();
  }, [outcome, refresh]);

  async function cancelPayment() {
    if (!id) return;
    const { error, response } = await api.POST("/checkout/cancel", { body: { invoiceId: id } });
    if (activeInvoiceId.current !== id) return;
    if (!response.ok) {
      flash.error(serverMessage(error) ?? "We couldn't confirm that cancellation. Refresh the invoice before you try again.");
      return;
    }
    setCheckout(null);
    setChoosing(null);
    flash.info("Payment canceled. Nothing was charged.");
  }

  function paymentDone(sessionId: string) {
    setCheckout(null);
    setChoosing(null);
    setPartOpen(false);
    setPartDollars("");
    setResultSession(sessionId);
  }

  const lines = (invoice?.charges ?? []).filter((c) => c.status !== "void" || invoice?.status === "void");

  async function payOnline(chosen: PaymentMethod, amountCents?: number) {
    if (!id || paying) return;
    setPaying(true);
    try {
      const { data, error, response } = await api.POST("/invoices/{id}/checkout", {
        params: { path: { id } },
        body: amountCents ? { method: chosen, amountCents } : { method: chosen },
      });
      if (activeInvoiceId.current !== id) return;
      if (response.status === 400) {
        flash.error(serverMessage(error) ?? "Check the amount and try again.");
        return;
      }
      if (response.status === 409) {
        flash.error(serverMessage(error) ?? "This invoice can't start a payment right now. Refresh it to check its payment status.");
        return;
      }
      if (!response.ok || !data?.clientSecret || !data.publishableKey) throw new Error("unavailable");
      setMethod(chosen);
      setCheckout(data);
    } catch {
      flash.error("Couldn't start the payment. Please try again.");
    } finally { setPaying(false); }
  }

  return (
    <PageShell
      title={invoice ? `Invoice ${invoice.reference}` : "Invoice"}
      backLink={
        asAdmin
          ? { to: "/admin/permits?tab=payments", label: "Payments" }
          : from
            ? { to: from, label: backLabel(from) }
            : { to: "/applications", label: "Back to my permits & applications" }
      }
      maxWidth="max-w-2xl"
    >
      {!loaded ? (
        <p className="text-slate-400 text-sm">Loading…</p>
      ) : othersInvoice && invoice ? (
        <div className="rounded-xl border bg-white p-6 text-sm text-slate-600 space-y-2">
          <p>
            This invoice belongs to {invoice.holderName || invoice.holderEmail}. Your personal pages show only your
            own invoices.
          </p>
          <Link className="inline-block font-medium hover:underline" style={{ color: brand }} to={`/admin/invoices/${invoice.id}`}>
            Open it in the admin view →
          </Link>
        </div>
      ) : notFound || !invoice ? (
        <div className="rounded-xl border bg-white p-6 text-sm text-slate-600 space-y-2">
          <p>We couldn't find that invoice — it may belong to another account.</p>
          {asAdmin ? (
            <Link className="underline" style={{ color: brand }} to="/admin/permits?tab=payments">
              Payments
            </Link>
          ) : (
            <Link className="underline" style={{ color: brand }} to="/applications">
              My permits &amp; applications
            </Link>
          )}
        </div>
      ) : (
        <div className="rounded-xl border bg-white overflow-hidden">
          <div className="px-6 py-4 text-white" style={{ backgroundColor: brand }}>
            <div className="flex items-center justify-between">
              <div>
                <div className="text-lg font-semibold">Invoice {invoice.reference}</div>
                <div className="text-sm opacity-90">Issued {new Date(invoice.issuedAt).toLocaleDateString()}</div>
                {asAdmin && (
                  <div className="text-sm opacity-90">Billed to {invoice.holderName || invoice.holderEmail}</div>
                )}
              </div>
              <InvoiceStatusBadge status={invoice.status} />
            </div>
          </div>
          <div className="p-6 space-y-4">
            {resultSession && result.outcome !== "idle" && (
              <div role="status" aria-label="Payment result" className="flex items-start justify-between gap-3 rounded-lg border bg-slate-50 p-4 text-sm">
                <div className="space-y-1">
                  <CheckoutResult outcome={result.outcome} amountCents={result.amountCents} />
                </div>
                <button
                  type="button"
                  aria-label="Dismiss"
                  className="shrink-0 rounded px-2 text-lg leading-none text-slate-500 hover:text-slate-800"
                  onClick={() => setResultSession(null)}
                >
                  ×
                </button>
              </div>
            )}
            {invoice.memo && <p className="text-sm text-slate-600">{invoice.memo}</p>}
            <ul className="divide-y">
              {lines.map((c) => (
                <li key={c.id} className="py-2 flex items-center justify-between gap-3 text-sm">
                  <span className="text-slate-800">
                    {c.description}
                    {c.status === "paid" && c.method && (
                      <span className="block text-xs text-slate-500">Paid by {paymentMethodLabel(c.method, c.cardBrand, c.cardLast4)}</span>
                    )}
                  </span>
                  <span className="flex items-center gap-2">
                    <ChargeStatusBadge status={c.status} />
                    <span className="font-medium tabular-nums">{money(c.amountCents)}</span>
                  </span>
                </li>
              ))}
            </ul>
            <div className="flex items-center justify-between border-t pt-3 text-sm">
              <span className="font-semibold text-slate-800">Total</span>
              <span className="font-semibold tabular-nums">{money(invoice.totalCents)}</span>
            </div>
            {/* A bank payment takes days to clear. Say so, so the holder knows the
                payment is on its way. */}
            {(invoice.payments ?? [])
              .filter((p) => p.status === "processing")
              .map((p) => (
                <p key={p.id} role="status" className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900">
                  Bank payment clearing — started {p.createdAt ? new Date(p.createdAt).toLocaleDateString() : "recently"}. Usually up
                  to 4 business days.
                </p>
              ))}
            {invoice.status === "void" ? (
              <p className="text-sm text-slate-500">This invoice was voided — nothing is due.</p>
            ) : invoice.balanceCents > 0 ? (
              <div className="space-y-3">
                {checkout && id ? (
                  <div className="space-y-2">
                    {/* The server restarts the attempt when the payer picks a different method. */}
                    <button type="button" className="text-sm underline" style={{ color: brand }} onClick={() => setCheckout(null)}>
                      Change payment method
                    </button>
                    <InvoicePayment
                      key={checkout.sessionId}
                      session={checkout}
                      returnTo={from ?? `/invoices/${id}`}
                      onDone={paymentDone}
                      onCancel={cancelPayment}
                    />
                  </div>
                ) : invoice.payable && id && !asAdmin && (
                  <div className="space-y-2">
                    <Button type="button" className="w-full" onClick={() => setChoosing({})} disabled={paying}>
                      {`Pay ${money(invoice.balanceCents)} online`}
                    </Button>
                    {!partOpen ? (
                      <button type="button" className="text-sm underline" style={{ color: brand }} onClick={() => setPartOpen(true)}>
                        Pay part of the balance instead
                      </button>
                    ) : (
                      <form
                        className="flex flex-wrap items-end gap-2"
                        onSubmit={(e) => {
                          e.preventDefault();
                          const cents = dollarsToCents(partDollars || "0");
                          if (!cents || Number.isNaN(cents)) return;
                          setChoosing({ amountCents: cents });
                        }}
                      >
                        <label className="text-sm text-slate-600">
                          <span className="block mb-1">Amount to pay now</span>
                          <input
                            className="w-32 rounded border border-slate-300 px-2 py-1.5"
                            inputMode="decimal"
                            placeholder="$"
                            value={partDollars}
                            onChange={(e) => setPartDollars(e.target.value)}
                            aria-label="Amount to pay now"
                          />
                        </label>
                        <Button type="submit" disabled={paying || !partDollars.trim()}>
                          Pay this amount online
                        </Button>
                        <p className="basis-full text-xs text-slate-500">
                          At least $1.00. The rest stays due. Any processing fee is priced on this amount.
                        </p>
                      </form>
                    )}
                    {choosing && (
                      <PaymentMethodChooser
                        invoiceId={id}
                        amountCents={choosing.amountCents}
                        initialMethod={method}
                        busy={paying}
                        onChoose={(m) => void payOnline(m, choosing.amountCents)}
                        onClose={() => setChoosing(null)}
                      />
                    )}
                  </div>
                )}
                <div className="rounded-lg bg-amber-50 border border-amber-200 p-4 text-sm text-amber-900 space-y-1">
                  <p className="font-semibold">Balance due: {money(invoice.balanceCents)}</p>
                  <p>
                    {asAdmin
                      ? "Record a payment or void the invoice with the harbormaster actions below."
                      : invoice.payable
                      ? "Prefer to pay in person? Bring a check or cash to the harbormaster's office and they'll mark this invoice paid."
                      : "Pay by check or cash directly to the harbormaster's office; they'll mark this invoice paid."}
                  </p>
                </div>
              </div>
            ) : (
              <p className="rounded-lg bg-green-50 border border-green-200 p-4 text-sm text-green-800">
                Settled{invoice.paidAt ? ` on ${new Date(invoice.paidAt).toLocaleDateString()}` : ""} — no payment is due.
              </p>
            )}
          </div>
        </div>
      )}
      {asAdmin && invoice && !othersInvoice && (
        <Card className="mt-5 p-4">
          <h2 className="mb-2 text-sm font-semibold text-slate-500">Harbormaster actions</h2>
          <InvoiceAdminActions invoice={invoice} onChange={refresh} />
        </Card>
      )}
    </PageShell>
  );
}
