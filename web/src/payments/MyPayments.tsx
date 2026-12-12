import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { formatMoment, money } from "../lib/format";
import { usePageTitle } from "../usePageTitle";
import { PageShell } from "../ui/PageShell";
import { Card } from "../ui/Card";
import { Button } from "../ui/Button";
import { PersonSection } from "../people/PersonHeader";
import { InvoicePayPanel } from "../invoice/InvoicePayPanel";
import { InvoiceStatusBadge } from "../invoice/InvoiceStatusBadge";
import { MyAccountSection } from "../sales/AccountSections";

type Invoice = components["schemas"]["Invoice"];
type Charge = components["schemas"]["Charge"];
type MyAccount = components["schemas"]["MyAccount"];

const HERE = "/account/payments";

// MyPayments is the ONE place a person sees everything they owe here and pays it: permit fees,
// counter sales (ice, bait), waitlist fees and manual invoices are all invoices, so each open
// invoice is a card with its lines and the shared pay panel. Account purchases not billed yet
// show below; they are not due until the harbormaster bills them. Paid invoices close the page.
export default function MyPayments() {
  usePageTitle("Payments");
  const brand = useBrand();
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [charges, setCharges] = useState<Charge[]>([]);
  const [account, setAccount] = useState<MyAccount | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  // An invoice whose pay panel is open stays on the page after it is paid, so the payment
  // result stays in view until the person closes it.
  const [openIds, setOpenIds] = useState<Set<string>>(new Set());
  const toggle = (id: string) =>
    setOpenIds((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const load = useCallback(async () => {
    try {
      const [inv, ch, acct] = await Promise.all([api.GET("/invoices/mine"), api.GET("/charges/mine"), api.GET("/me/account")]);
      if (!inv.response.ok || !ch.response.ok || !acct.response.ok) throw new Error("load");
      setInvoices(inv.data?.invoices ?? []);
      setCharges(ch.data?.charges ?? []);
      setAccount(acct.data ?? null);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoaded(true);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const due = invoices
    .filter((i) => (i.status === "open" && i.balanceCents > 0) || openIds.has(i.id))
    .sort((a, b) => a.issuedAt.localeCompare(b.issuedAt));
  const settled = invoices
    .filter((i) => (i.status === "paid" || i.status === "refunded") && !openIds.has(i.id))
    .sort((a, b) => (b.paidAt ?? b.issuedAt).localeCompare(a.paidAt ?? a.issuedAt));
  const dueCents = account?.dueCents ?? due.reduce((n, i) => n + i.balanceCents, 0);
  const dueCount = due.filter((i) => i.balanceCents > 0).length;

  return (
    <PageShell title="Payments" subtitle="Everything you owe here, in one place: permits, purchases and other fees.">
      {!loaded ? (
        <p className="text-slate-400">Loading…</p>
      ) : failed ? (
        <p role="alert" className="text-sm text-red-700">We could not load your payments. Reload the page to try again.</p>
      ) : (
        <div className="space-y-8">
          <Card className="p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-tideline-slate">Balance due</p>
                <p className={`tideline-tabular text-2xl font-bold ${dueCents > 0 ? "text-tideline-magenta" : "text-tideline-abyss"}`}>{money(dueCents)}</p>
              </div>
              <p className="text-sm text-tideline-slate">
                {dueCents > 0
                  ? `On ${dueCount} ${dueCount === 1 ? "invoice" : "invoices"}. Pay each one below, by card or bank, in full or in part.`
                  : "You have nothing to pay now."}
              </p>
            </div>
            {(account?.unbilledCents ?? 0) > 0 && (
              <p className="mt-2 text-sm text-slate-500">
                Plus {money(account!.unbilledCents)} on account, which the harbormaster bills later.
              </p>
            )}
          </Card>

          <PersonSection title="Due now">
            {due.length === 0 ? (
              <p className="text-sm text-slate-500">Nothing is due. ✓</p>
            ) : (
              <ul className="space-y-4" aria-label="Invoices due">
                {due.map((inv) => (
                  <li key={inv.id}>
                    <DueInvoice
                      invoice={inv}
                      lines={charges.filter((c) => c.invoiceId === inv.id && c.status === "owed")}
                      open={openIds.has(inv.id)}
                      onToggle={() => toggle(inv.id)}
                      onChanged={load}
                    />
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 text-xs text-slate-500">You can also pay by check or cash at the harbormaster's office.</p>
          </PersonSection>

          <MyAccountSection account={account} />

          {settled.length > 0 && (
            <PersonSection title="Paid">
              <Card>
                <ul className="divide-y" aria-label="Paid invoices">
                  {settled.map((inv) => (
                    <li key={inv.id}>
                      <Link to={`/invoices/${inv.id}`} state={{ from: HERE }} className="flex items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-slate-50">
                        <span className="min-w-0">
                          <span className="block font-medium text-slate-800">Invoice {inv.reference}</span>
                          <span className="block truncate text-xs text-slate-500">
                            {inv.memo ? `${inv.memo} · ` : ""}
                            {inv.paidAt ? `paid ${formatMoment(inv.paidAt)}` : `issued ${formatMoment(inv.issuedAt)}`}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-2">
                          <span className="tabular-nums">{money(inv.totalCents)}</span>
                          <InvoiceStatusBadge status={inv.status} />
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </Card>
            </PersonSection>
          )}

          <p className="text-sm">
            <Link to="/applications" className="underline" style={{ color: brand }}>See your permits</Link>
          </p>
        </div>
      )}
    </PageShell>
  );
}

// DueInvoice is one open invoice: what it is for (its owed lines), what is due, and a Pay
// button that opens the shared pay panel in place.
function DueInvoice({ invoice, lines, open, onToggle, onChanged }: {
  invoice: Invoice;
  lines: Charge[];
  open: boolean;
  onToggle: () => void;
  onChanged: () => Promise<void>;
}) {
  const paid = invoice.totalCents - invoice.balanceCents;
  const settled = invoice.balanceCents === 0;
  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold text-slate-900">Invoice {invoice.reference}</p>
          <p className="text-xs text-slate-500">
            {invoice.memo ? `${invoice.memo} · ` : ""}issued {formatMoment(invoice.issuedAt)}
          </p>
        </div>
        <div className="text-right">
          {settled ? (
            <p className="font-semibold text-tideline-abyss">Paid ✓</p>
          ) : (
            <p className="tideline-tabular font-semibold text-tideline-magenta">{money(invoice.balanceCents)} due</p>
          )}
          {paid > 0 && !settled && <p className="tideline-tabular text-xs text-tideline-slate">{money(paid)} paid of {money(invoice.totalCents)}</p>}
        </div>
      </div>
      {lines.length > 0 && (
        <ul className="mt-3 divide-y divide-tideline-line rounded-lg border border-tideline-line text-sm" aria-label={`Lines of invoice ${invoice.reference}`}>
          {lines.map((l) => (
            <li key={l.id} className="flex items-center justify-between gap-2 px-3 py-2">
              <span className="min-w-0 text-tideline-abyss">{l.description}</span>
              <span className="tideline-tabular shrink-0">{money(l.amountCents)}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button
          type="button"
          size="sm"
          variant={open ? "secondary" : "primary"}
          className={open ? undefined : "bg-tideline-magenta! hover:bg-tideline-magenta-hover!"}
          onClick={onToggle}
          aria-expanded={open}
        >
          {open ? (settled ? "Done" : "Close payment") : `Pay ${money(invoice.balanceCents)}`}
        </Button>
        <Link to={`/invoices/${invoice.id}`} state={{ from: HERE }} className="text-sm text-slate-600 underline">
          View invoice
        </Link>
      </div>
      {open && (
        <div className="mt-4">
          <InvoicePayPanel invoiceId={invoice.id} returnTo={HERE} onChanged={onChanged} />
        </div>
      )}
    </Card>
  );
}
