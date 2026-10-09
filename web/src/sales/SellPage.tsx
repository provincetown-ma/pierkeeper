import { useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { useFlash } from "../flash/FlashProvider";
import { serverField, serverMessage } from "../lib/apiCall";
import { money } from "../lib/format";
import { PageShell } from "../ui/PageShell";
import { Button } from "../ui/Button";
import { FormStep } from "../ui/FormStep";
import { Segmented } from "../ui/Segmented";
import { ChosenCustomer, CustomerSearch } from "../people/CustomerPicker";
import { InvoiceWatch } from "../invoice/InvoiceWatch";
import { accountLine } from "./accountText";

type AdminUser = components["schemas"]["AdminUser"];
type Product = components["schemas"]["Product"];
type CustomerAccount = components["schemas"]["CustomerAccount"];
type SaleRequest = components["schemas"]["SaleRequest"];
type SaleResult = components["schemas"]["SaleResult"];
type Settlement = SaleRequest["settlement"];
type Method = NonNullable<SaleRequest["method"]>;

// SellPage records a counter sale: a dock hand picks the customer, taps the products, and
// chooses how it is settled: on the customer's account, paid now in cash or check, or paid on
// the customer's phone from the emailed invoice. It is one POST /admin/sales. The server
// decides the price, the account rules and the limit; the page only shows them.
export default function SellPage() {
  usePageTitle("Sell");
  const brand = useBrand();
  const flash = useFlash();
  const [params] = useSearchParams();

  const [users, setUsers] = useState<AdminUser[]>([]);
  const [products, setProducts] = useState<Product[] | null>(null);
  const [customer, setCustomer] = useState<AdminUser | null>(null);
  const [account, setAccount] = useState<CustomerAccount | null>(null);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [settlement, setSettlement] = useState<Settlement | null>(null);
  const [method, setMethod] = useState<Method>("cash");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ field?: string; message: string } | null>(null);
  const [result, setResult] = useState<SaleResult | null>(null);

  useEffect(() => {
    void api.GET("/admin/users", { params: { query: { role: "all" } } }).then(({ data }) => {
      const list = data ?? [];
      setUsers(list);
      // Opened from a person's page: that customer is already chosen.
      const pre = params.get("customer");
      if (pre) setCustomer(list.find((x) => x.id === pre) ?? null);
    });
    void api.GET("/admin/products").then(({ data }) => setProducts((data ?? []).filter((p) => p.active && p.glCodeUsable)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The customer's account: may they buy on account, and how much do they owe on it.
  const customerId = customer?.id;
  useEffect(() => {
    setAccount(null);
    if (!customerId) return;
    void api.GET("/admin/users/{id}/account", { params: { path: { id: customerId } } }).then(({ data }) => setAccount(data ?? null));
  }, [customerId]);

  // Put on account is the default for a customer who may buy on account; else paid now.
  useEffect(() => {
    if (!account) return;
    setSettlement((s) => (s === "account" && !account.allowed ? "paid" : s ?? (account.allowed ? "account" : "paid")));
  }, [account]);

  const lines = (products ?? []).filter((p) => (qty[p.id] ?? 0) > 0);
  const totalCents = lines.reduce((n, p) => n + p.priceCents * (qty[p.id] ?? 0), 0);
  const change = (id: string, by: number) => {
    setErr(null);
    setQty((q) => ({ ...q, [id]: Math.max(0, Math.min(999, (q[id] ?? 0) + by)) }));
  };
  // setQuantity takes a typed quantity: digits only, empty = 0, at most 999 (the server's limit).
  const setQuantity = (id: string, text: string) => {
    setErr(null);
    const digits = text.replace(/\D/g, "");
    setQty((q) => ({ ...q, [id]: Math.min(999, digits === "" ? 0 : Number(digits)) }));
  };

  function reset(keepCustomer: boolean) {
    if (!keepCustomer) setCustomer(null);
    else if (customer) {
      // Read the account again: the sale changed it.
      void api.GET("/admin/users/{id}/account", { params: { path: { id: customer.id } } }).then(({ data }) => setAccount(data ?? null));
    }
    setResult(null);
    setQty({});
    setReference("");
    setNote("");
    setErr(null);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !customer || !settlement || lines.length === 0) return;
    setErr(null);
    const body: SaleRequest = {
      customerUserId: customer.id,
      lines: lines.map((p) => ({ productId: p.id, quantity: qty[p.id] })),
      settlement,
    };
    if (settlement === "paid") {
      body.method = method;
      if (reference.trim()) body.reference = reference.trim();
    }
    if (settlement === "pay_on_phone" && note.trim()) body.note = note.trim();
    setBusy(true);
    const { data, error, response } = await api.POST("/admin/sales", { body });
    setBusy(false);
    if (!response.ok || !data) {
      const message = serverMessage(error) ?? "Couldn't record the sale. Please try again.";
      setErr({ field: serverField(error), message });
      flash.error(message);
      return;
    }
    setResult(data);
  }

  if (result) return <SaleDone res={result} brand={brand} onAnother={reset} />;

  const missing = !customer
    ? "Choose the customer."
    : lines.length === 0
      ? "Add at least one product."
      : !settlement
        ? "Choose how it is paid."
        : null;
  const who = customer ? customer.displayName || customer.email : "";
  const buttonLabel = busy
    ? "Recording…"
    : settlement === "account"
      ? `Put ${money(totalCents)} on account`
      : settlement === "paid"
        ? `Record sale · collect ${money(totalCents)} ${method}`
        : settlement === "pay_on_phone"
          ? `Email the invoice · ${money(totalCents)}`
          : "Record sale";

  return (
    <PageShell title="Sell" subtitle="Record a counter sale: choose the customer, the products, and how it is paid." maxWidth="max-w-3xl">
      <form onSubmit={(e) => void submit(e)} className="space-y-5">
        <FormStep n={1} title="Customer">
          {customer ? (
            <div className="space-y-2">
              <ChosenCustomer customer={customer} onChange={() => setCustomer(null)} />
              {account && <p className="text-sm text-slate-600">{accountLine(account)}</p>}
            </div>
          ) : (
            <CustomerSearch users={users} brand={brand} onPick={setCustomer} />
          )}
        </FormStep>

        <FormStep n={2} title="Products">
          {products === null ? (
            <p className="text-sm text-slate-400">Loading…</p>
          ) : products.length === 0 ? (
            <p className="text-sm text-slate-500">
              No products are on sale. <Link to="/admin/products" className="underline">Add products</Link>
            </p>
          ) : (
            <ul className="grid gap-2 sm:grid-cols-2" aria-label="Products">
              {products.map((p) => {
                const n = qty[p.id] ?? 0;
                const bad = err?.field === `lines[${lines.findIndex((l) => l.id === p.id)}].productId` && n > 0;
                return (
                  <li key={p.id} className={`flex items-center justify-between gap-2 rounded-lg border p-2 ${bad ? "border-red-500" : n > 0 ? "border-slate-400" : "border-slate-200"} ${n > 0 ? "bg-slate-50" : ""}`}>
                    <button type="button" className="min-w-0 flex-1 text-left text-sm" onClick={() => change(p.id, 1)} aria-label={`Add ${p.name}`}>
                      <span className="block font-medium text-slate-800">{p.name}</span>
                      <span className="block text-slate-500">
                        {money(p.priceCents)} / {p.unit}
                      </span>
                    </button>
                    <span className="flex items-center gap-1">
                      <button type="button" className="h-8 w-8 rounded border text-lg disabled:opacity-40" disabled={n === 0} onClick={() => change(p.id, -1)} aria-label={`One less ${p.name}`}>
                        −
                      </button>
                      {/* The quantity can be typed (a box of 40 bags) as well as stepped. */}
                      <input
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        className="h-8 w-12 rounded border border-slate-300 text-center tabular-nums"
                        value={n === 0 ? "" : String(n)}
                        placeholder="0"
                        onFocus={(e) => e.currentTarget.select()}
                        onChange={(e) => setQuantity(p.id, e.target.value)}
                        aria-label={`${p.name} quantity`}
                      />
                      <button type="button" className="h-8 w-8 rounded border text-lg" onClick={() => change(p.id, 1)} aria-label={`One more ${p.name}`}>
                        +
                      </button>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          {err?.field?.startsWith("lines") && <p className="mt-2 text-sm text-red-600">{err.message}</p>}
          <p className="mt-3 text-right text-sm text-slate-700">
            Total <span className="text-lg font-semibold text-slate-900" aria-label="Total">{money(totalCents)}</span>
          </p>
        </FormStep>

        <FormStep n={3} title="Payment">
          {!customer ? (
            <p className="text-sm text-slate-500">Choose the customer first.</p>
          ) : (
            <div className="space-y-3">
              <div role="radiogroup" aria-label="How it is paid" className="space-y-2">
                <SettleOption
                  value="account"
                  current={settlement}
                  onChange={setSettlement}
                  label="Put on account"
                  hint={account && !account.allowed ? `${who} cannot buy on account.` : "Billed later with their other account purchases."}
                  disabled={!account || !account.allowed}
                />
                <SettleOption value="paid" current={settlement} onChange={setSettlement} label="Paid now" hint="Cash or check, taken at the counter." />
                <SettleOption value="pay_on_phone" current={settlement} onChange={setSettlement} label="Pay on your phone" hint="We email the invoice; they pay it online here." />
              </div>
              {settlement === "paid" && (
                <div className="flex flex-wrap items-end gap-3">
                  <Segmented
                    label="Paid by"
                    value={method}
                    onChange={setMethod}
                    brand={brand}
                    options={[
                      { value: "cash", label: "Cash" },
                      { value: "check", label: "Check" },
                    ]}
                  />
                  <label className="text-sm">
                    <span className="mb-1 block text-slate-600">Reference (optional)</span>
                    <input className="w-40 rounded-lg border border-slate-300 px-3 py-2 text-sm" placeholder={method === "check" ? "Check #" : "Receipt #"} value={reference} onChange={(e) => setReference(e.target.value)} aria-label="Reference" />
                  </label>
                </div>
              )}
              {settlement === "pay_on_phone" && (
                <label className="block text-sm">
                  <span className="mb-1 block text-slate-600">Note on the email (optional)</span>
                  <input className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Note" maxLength={2000} />
                </label>
              )}
              {(err?.field === "settlement" || err?.field === "method") && <p className="text-sm text-red-600">{err.message}</p>}
            </div>
          )}
        </FormStep>

        {err && !err.field && (
          <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            {err.message}
          </p>
        )}
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-slate-500">{missing ?? "Ready."}</p>
          <Button type="submit" disabled={!!missing || busy}>
            {buttonLabel}
          </Button>
        </div>
      </form>
    </PageShell>
  );
}

function SettleOption({
  value,
  current,
  onChange,
  label,
  hint,
  disabled = false,
}: {
  value: Settlement;
  current: Settlement | null;
  onChange: (v: Settlement) => void;
  label: string;
  hint: string;
  disabled?: boolean;
}) {
  return (
    <label className={`flex items-start gap-2 rounded-lg border p-2 text-sm ${disabled ? "text-slate-400" : "text-slate-700"}`}>
      <input type="radio" name="settlement" className="mt-0.5" checked={current === value} disabled={disabled} onChange={() => onChange(value)} />
      <span>
        <span className="block font-medium">{label}</span>
        <span className="block text-xs text-slate-500">{hint}</span>
      </span>
    </label>
  );
}

// SaleDone is the result: what was sold, how it was settled, and the next steps.
function SaleDone({ res, brand, onAnother }: { res: SaleResult; brand: string; onAnother: (keepCustomer: boolean) => void }) {
  const who = res.customerName;
  const headline =
    res.settlement === "account"
      ? `Put ${money(res.totalCents)} on ${who}'s account.`
      : res.settlement === "paid"
        ? res.payment === "failed"
          ? `Sale recorded for ${who}, but the payment was not recorded.`
          : `Paid · ${money(res.totalCents)} ${res.method ?? "cash"}.`
        : `Invoice for ${money(res.totalCents)} emailed to ${who}.`;
  return (
    <PageShell title="Sale recorded" maxWidth="max-w-3xl">
      <section role="status" aria-label="Sale recorded" className="rounded-xl border border-emerald-200 bg-emerald-50 p-5">
        <p className="text-lg font-semibold text-emerald-900">{headline}</p>
        <ul className="mt-2 space-y-1 text-sm text-emerald-900">
          {res.lines.map((l) => (
            <li key={l.chargeId} className="flex justify-between gap-3">
              <span>{l.description}</span>
              <span className="tabular-nums">{money(l.amountCents)}</span>
            </li>
          ))}
          {res.settlement === "account" && res.accountUnpaidCents != null && <li>Their account now owes {money(res.accountUnpaidCents)}.</li>}
          {res.message && <li className="font-medium text-red-700">{res.message}</li>}
        </ul>
        {res.settlement === "pay_on_phone" && res.invoiceId && <InvoiceWatch invoiceId={res.invoiceId} canResend />}
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className="rounded-lg px-3 py-2 text-sm font-medium text-white" style={{ background: brand }} onClick={() => onAnother(true)}>
            Another sale for {who}
          </button>
          <button type="button" className="rounded-lg border bg-white px-3 py-2 text-sm text-slate-700" onClick={() => onAnother(false)}>
            New customer
          </button>
          <Link to={`/admin/users/${res.customerUserId}`} className="rounded-lg border bg-white px-3 py-2 text-sm text-slate-700">
            Open the customer
          </Link>
          {res.invoiceId && (
            <Link to={`/admin/invoices/${res.invoiceId}`} className="rounded-lg border bg-white px-3 py-2 text-sm text-slate-700">
              Open the invoice
            </Link>
          )}
        </div>
      </section>
    </PageShell>
  );
}
