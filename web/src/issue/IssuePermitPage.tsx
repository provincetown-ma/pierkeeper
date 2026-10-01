import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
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
import { Link } from "react-router-dom";
import { usePermitChoice } from "../permitform/usePermitChoice";
import { PermitChoice } from "../permitform/PermitChoice";

type AdminUser = components["schemas"]["AdminUser"];
type IssueRequest = components["schemas"]["IssueRequest"];
type IssueResult = components["schemas"]["IssueResult"];
type Payment = IssueRequest["payment"];
type Method = NonNullable<IssueRequest["method"]>;

// IssuePermitPage is the harbormaster's in-person sign-up: someone walks into the office, and the
// harbormaster goes from "who are you" to an issued, paid permit on ONE page — customer, permit,
// payment, one button. It is the only way an admin issues a permit for someone (it replaced the
// harbor editor's bare "Owner" picker, which set an owner with no permit, invoice or record).
// Everything is one POST /admin/permits/issue, so the result is the same record as any permit.
// The permit choice (type, place, boat, answers) is the SHARED permitform, the same one a boater
// uses to apply.
export default function IssuePermitPage() {
  usePageTitle("Issue a permit");
  const brand = useBrand();
  const flash = useFlash();
  const [params] = useSearchParams();

  // 1. Customer: an existing one, or a new one.
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [customer, setCustomer] = useState<AdminUser | null>(null);
  const [search, setSearch] = useState("");
  const [isNew, setIsNew] = useState(false);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");

  // 2. Permit: the shared choice, plus the permit number.
  const c = usePermitChoice({ mode: "admin", customerId: customer?.id, presetMooringId: params.get("mooring") });
  const [permitNumber, setPermitNumber] = useState("");
  const numberTouched = useRef(false);

  // 3. Payment.
  const [feeCents, setFeeCents] = useState<number | null>(null);
  const [payment, setPayment] = useState<Payment>("paid");
  const [method, setMethod] = useState<Method>("cash");
  const [reference, setReference] = useState("");

  const [busy, setBusy] = useState(false);
  const [errorField, setErrorField] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  // A refused spot stays marked until the harbormaster chooses another.
  useEffect(() => {
    if (errorField === "inventoryUnitId") {
      setErrorField(null);
      setErrorMessage(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.unitId]);
  const [result, setResult] = useState<{ res: IssueResult; who: string; type: string } | null>(null);
  const [quoteNonce, setQuoteNonce] = useState(0);

  useEffect(() => {
    void api.GET("/admin/users", { params: { query: { role: "all" } } }).then(({ data }) => {
      const list = data ?? [];
      setUsers(list);
      // Opened from a person's page: that customer is already chosen.
      const pre = params.get("customer");
      if (pre) setCustomer(list.find((x) => x.id === pre) ?? null);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The fee (the grant's own pricing rule) and the next permit number, whenever they can change.
  const typeId = c.typeId;
  const loaFt = c.loaFt;
  useEffect(() => {
    setFeeCents(null);
    if (!typeId) return;
    const query: { permitTypeId: string; loaFt?: number } = { permitTypeId: typeId };
    if (loaFt && loaFt > 0) query.loaFt = loaFt;
    void api.GET("/admin/permits/issue/quote", { params: { query } }).then(({ data }) => {
      if (!data) return;
      setFeeCents(data.feeCents);
      if (!numberTouched.current) setPermitNumber(data.suggestedPermitNumber);
    });
  }, [typeId, loaFt, quoteNonce]);

  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    return users.filter((u) => `${u.displayName ?? ""} ${u.email}`.toLowerCase().includes(q)).slice(0, 6);
  }, [search, users]);
  const looksLikeEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(search.trim());

  function startNew(prefill = "") {
    setCustomer(null);
    setIsNew(true);
    if (looksLikeEmail || prefill) setEmail(prefill || search.trim());
    setSearch("");
  }

  function reset(keepCustomer: boolean) {
    // "Another permit for …" keeps the customer, even one created a moment ago.
    if (keepCustomer && result && !customer) {
      setCustomer({ id: result.res.customerUserId, email: email.trim(), displayName: name.trim() || null, role: "user", status: "active", emailVerified: false } as AdminUser);
      setIsNew(false);
    }
    setResult(null);
    if (!keepCustomer) {
      setCustomer(null);
      setIsNew(false);
      setEmail("");
      setName("");
      setPhone("");
    }
    c.resetPlace();
    setReference("");
    numberTouched.current = false;
    setPermitNumber("");
    setQuoteNonce((n) => n + 1); // re-quote for the next number
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setErrorField(null);
    setErrorMessage(null);
    const sel = c.selection();
    const body: IssueRequest = {
      permitTypeId: sel.permitTypeId,
      permitNumber: permitNumber.trim(),
      payment: feeCents === 0 ? "invoice" : payment,
      fieldValues: sel.fieldValues,
      hmFieldValues: sel.hmFieldValues,
    };
    if (customer) body.customerUserId = customer.id;
    else {
      body.email = email.trim();
      if (name.trim()) body.name = name.trim();
      if (phone.trim()) body.phone = phone.trim();
    }
    if (sel.inventoryUnitId) body.inventoryUnitId = sel.inventoryUnitId;
    if (sel.mooringId) body.mooringId = sel.mooringId;
    if (sel.point) body.point = sel.point;
    if (sel.vesselId) body.vesselId = sel.vesselId;
    if (sel.vessel) {
      body.vesselName = sel.vessel.name;
      body.vesselType = sel.vessel.type;
      if (sel.vessel.loaFt) body.vesselLoaFt = sel.vessel.loaFt;
    }
    if (body.payment === "paid") {
      body.method = method;
      if (reference.trim()) body.reference = reference.trim();
    }
    setBusy(true);
    const { data, error, response } = await api.POST("/admin/permits/issue", { body });
    setBusy(false);
    if (!response.ok || !data) {
      const msg = serverMessage(error) ?? "Couldn't issue the permit. Please try again.";
      setErrorField(serverField(error) ?? null);
      setErrorMessage(msg);
      flash.error(msg);
      // A spot taken a moment ago: read the types again so it shows as taken.
      if (serverField(error) === "inventoryUnitId") void c.reloadTypes();
      return;
    }
    const who = customer ? customer.displayName || customer.email : name.trim() || email.trim();
    setResult({ res: data, who, type: c.type?.name ?? "Permit" });
    if (data.payment === "failed") flash.error(data.message ?? "The payment was not recorded.");
  }

  if (result) return <IssueDone result={result} brand={brand} onAnother={reset} />;

  const needCustomer = !customer && !(isNew && email.trim());
  const choiceMissing = c.missing();
  const canIssue = !needCustomer && !choiceMissing && !!permitNumber.trim() && !busy;
  const errBorder = (f: string) => (errorField === f ? "border-red-500 ring-1 ring-red-300" : "border-slate-300");
  const input = "w-full rounded-lg border px-3 py-2 text-sm";
  const type = c.type;

  return (
    <PageShell title="Issue a permit" subtitle="Sign a customer up in person: choose or add them, choose the permit, take the payment." maxWidth="max-w-3xl">
      <form onSubmit={(e) => void submit(e)} className="space-y-5">
        <FormStep n={1} title="Customer">
          {customer ? (
            <div className="flex items-center justify-between gap-3 rounded-lg border bg-slate-50 px-3 py-2">
              <div className="min-w-0 text-sm">
                <div className="font-medium text-slate-800">{customer.displayName || customer.email}</div>
                <div className="text-slate-500">{customer.email}</div>
              </div>
              <button type="button" className="text-sm underline text-slate-500" onClick={() => setCustomer(null)}>
                Change
              </button>
            </div>
          ) : isNew ? (
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-sm sm:col-span-3">
                <span className="mb-1 block text-slate-600">Email (their sign-in, and where the permit is sent)</span>
                <input autoFocus type="email" className={`${input} ${errBorder("email")}`} value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Email" />
              </label>
              <label className="text-sm sm:col-span-2">
                <span className="mb-1 block text-slate-600">Full name</span>
                <input className={`${input} border-slate-300`} value={name} onChange={(e) => setName(e.target.value)} aria-label="Full name" />
              </label>
              <label className="text-sm">
                <span className="mb-1 block text-slate-600">Phone</span>
                <input className={`${input} border-slate-300`} value={phone} onChange={(e) => setPhone(e.target.value)} aria-label="Phone" />
              </label>
              <button type="button" className="text-left text-sm underline text-slate-500 sm:col-span-3" onClick={() => setIsNew(false)}>
                Find an existing customer instead
              </button>
            </div>
          ) : (
            <div className="relative">
              <input
                autoFocus
                className={`${input} border-slate-300`}
                placeholder="Search by name or email"
                aria-label="Search customers"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  // Enter picks the only match, or starts a new customer from a typed email.
                  if (e.key !== "Enter") return;
                  e.preventDefault();
                  if (matches.length === 1) {
                    setCustomer(matches[0]);
                    setSearch("");
                  } else if (matches.length === 0 && looksLikeEmail) startNew();
                }}
              />
              {(matches.length > 0 || search.trim()) && (
                <ul className="absolute z-20 mt-1 w-full overflow-hidden rounded-lg border bg-white shadow-lg" role="listbox" aria-label="Customers">
                  {matches.map((u) => (
                    <li key={u.id}>
                      <button
                        type="button"
                        role="option"
                        aria-selected={false}
                        className="block w-full px-3 py-2 text-left text-sm hover:bg-slate-50"
                        onClick={() => {
                          setCustomer(u);
                          setSearch("");
                        }}
                      >
                        <span className="font-medium text-slate-800">{u.displayName || u.email}</span>
                        {u.displayName && <span className="ml-2 text-slate-500">{u.email}</span>}
                      </button>
                    </li>
                  ))}
                  <li>
                    <button type="button" className="block w-full border-t px-3 py-2 text-left text-sm font-medium hover:bg-slate-50" style={{ color: brand }} onClick={() => startNew()}>
                      + New customer{looksLikeEmail ? `: ${search.trim()}` : ""}
                    </button>
                  </li>
                </ul>
              )}
              <button type="button" className="mt-2 text-sm underline text-slate-500" onClick={() => startNew()}>
                New customer
              </button>
            </div>
          )}
        </FormStep>

        <FormStep n={2} title="Permit">
          <PermitChoice c={c} brand={brand} errorField={errorField} errorMessage={errorMessage}>
            <label className="text-sm">
              <span className="mb-1 block text-slate-600">Permit number</span>
              <input
                className={`${input} ${errBorder("permitNumber")}`}
                value={permitNumber}
                onChange={(e) => {
                  numberTouched.current = true;
                  setPermitNumber(e.target.value);
                }}
                aria-label="Permit number"
                placeholder="e.g. K-101"
              />
            </label>
          </PermitChoice>
        </FormStep>

        <FormStep n={3} title="Payment">
          {!type ? (
            <p className="text-sm text-slate-500">Choose a permit to see its fee.</p>
          ) : feeCents == null ? (
            <p className="text-sm text-slate-400">Pricing…</p>
          ) : feeCents === 0 ? (
            <p className="text-sm text-slate-600">This permit is free. Nothing to collect.</p>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-slate-700">
                Fee <span className="text-lg font-semibold text-slate-900">{money(feeCents)}</span>
                {type.pricingMode === "per_foot" && !loaFt && <span className="ml-2 text-xs text-amber-700">Enter the boat's length for the per-foot price.</span>}
              </p>
              <Segmented
                label="Payment"
                value={payment}
                onChange={setPayment}
                brand={brand}
                options={[
                  { value: "paid", label: "Paid now" },
                  { value: "invoice", label: "Pay online now" },
                  { value: "waive", label: "No charge" },
                ]}
              />
              {payment === "paid" && (
                <div className="flex flex-wrap items-end gap-3">
                  <Segmented
                    label="Paid by"
                    value={method}
                    onChange={setMethod}
                    brand={brand}
                    options={[
                      { value: "cash", label: "Cash" },
                      { value: "check", label: "Check" },
                      { value: "other", label: "Other" },
                    ]}
                  />
                  <label className="text-sm">
                    <span className="mb-1 block text-slate-600">Reference (optional)</span>
                    <input className="w-40 rounded-lg border border-slate-300 px-3 py-2 text-sm" placeholder={method === "check" ? "Check #" : "Receipt #"} value={reference} onChange={(e) => setReference(e.target.value)} aria-label="Reference" />
                  </label>
                </div>
              )}
              {payment === "invoice" && (
                <p className="text-xs text-slate-500">
                  We email the invoice. The customer can pay it on their phone right here, or later, whole or in part. You'll see it arrive.
                </p>
              )}
              {payment === "waive" && <p className="text-xs text-slate-500">The fee is waived: its invoice is voided and nothing is owed.</p>}
            </div>
          )}
        </FormStep>

        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-slate-500">
            {needCustomer ? "Choose or add the customer." : choiceMissing ?? (!permitNumber.trim() ? "Enter the permit number." : "Ready.")}
          </p>
          <Button type="submit" disabled={!canIssue}>
            {busy
              ? "Issuing…"
              : feeCents && feeCents > 0 && payment === "paid"
                ? `Issue permit · collect ${money(feeCents)}`
                : "Issue permit"}
          </Button>
        </div>
      </form>
    </PageShell>
  );
}

// IssueDone is the result: what was issued, how the fee was settled, and the next steps.
function IssueDone({ result, brand, onAnother }: { result: { res: IssueResult; who: string; type: string }; brand: string; onAnother: (keepCustomer: boolean) => void }) {
  const { res, who, type } = result;
  const settled: Record<string, string> = {
    paid: `Paid ${money(res.feeCents)}.`,
    invoice: res.newCustomer
      ? `Welcome email sent with a link to set a password and pay ${money(res.feeCents)}.`
      : `Invoice for ${money(res.feeCents)} emailed to the customer.`,
    waived: "Fee waived. Nothing is owed.",
    none: "No fee.",
    failed: res.message ?? "The payment was not recorded. Settle it from the invoice.",
  };
  return (
    <PageShell title="Permit issued" maxWidth="max-w-3xl">
      <section role="status" aria-label="Permit issued" className="rounded-xl border border-emerald-200 bg-emerald-50 p-5">
        <p className="text-lg font-semibold text-emerald-900">
          {type} #{res.permitNumber} issued to {who}.
        </p>
        <ul className="mt-2 space-y-1 text-sm text-emerald-900">
          <li className={res.payment === "failed" ? "font-medium text-red-700" : ""}>{settled[res.payment] ?? ""}</li>
          {res.newCustomer && res.payment !== "invoice" && <li>We created their account and emailed them a link to set a password.</li>}
          {res.conditional && <li>Their profile is incomplete, so the permit is conditional until they finish it.</li>}
          {!res.newCustomer && <li>The permit was emailed to them.</li>}
        </ul>
        {res.payment === "invoice" && res.invoiceId && <InvoiceWatch invoiceId={res.invoiceId} canResend={!res.newCustomer} />}
        <div className="mt-4 flex flex-wrap gap-2">
          <Link to={`/admin/permits/${res.permitNumber || res.applicationId}`} className="rounded-lg px-3 py-2 text-sm font-medium text-white" style={{ background: brand }}>
            Open the permit
          </Link>
          <Link to={`/admin/users/${res.customerUserId}`} className="rounded-lg border bg-white px-3 py-2 text-sm text-slate-700">
            Open the customer
          </Link>
          {res.invoiceId && res.payment !== "waived" && (
            <Link to={`/admin/invoices/${res.invoiceId}`} className="rounded-lg border bg-white px-3 py-2 text-sm text-slate-700">
              Open the invoice
            </Link>
          )}
          <button type="button" className="rounded-lg border bg-white px-3 py-2 text-sm text-slate-700" onClick={() => onAnother(true)}>
            Another permit for {who}
          </button>
          <button type="button" className="rounded-lg border bg-white px-3 py-2 text-sm text-slate-700" onClick={() => onAnother(false)}>
            New customer
          </button>
        </div>
      </section>
    </PageShell>
  );
}

// InvoiceWatch follows the invoice while the customer pays on their phone at the counter: it
// reads the invoice every few seconds and says when the money arrives. It stops once the invoice
// is settled, or after about ten minutes.
function InvoiceWatch({ invoiceId, canResend }: { invoiceId: string; canResend: boolean }) {
  const flash = useFlash();
  const [inv, setInv] = useState<components["schemas"]["Invoice"] | null>(null);
  const [gaveUp, setGaveUp] = useState(false);
  useEffect(() => {
    let tries = 0;
    let stop = false;
    const tick = async () => {
      const { data } = await api.GET("/invoices/{id}", { params: { path: { id: invoiceId } } });
      if (stop) return;
      if (data) setInv(data);
      const clearing = (data?.payments ?? []).some((p) => p.status === "processing");
      if (data && (data.status !== "open" || data.balanceCents === 0 || clearing)) return;
      if (++tries >= 200) {
        setGaveUp(true);
        return;
      }
      timer = window.setTimeout(() => void tick(), 3000);
    };
    let timer = window.setTimeout(() => void tick(), 0);
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, [invoiceId]);

  const clearing = (inv?.payments ?? []).some((p) => p.status === "processing");
  const paid = !!inv && (inv.status === "paid" || inv.balanceCents === 0);
  async function resend() {
    const { response } = await api.POST("/admin/invoices/{id}/resend", { params: { path: { id: invoiceId } } });
    if (response.ok) flash.success("Invoice email sent again.");
    else flash.error("Couldn't resend the email.");
  }
  return (
    <div role="status" aria-label="Invoice payment" className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-white p-3 text-sm">
      <span className={paid ? "font-medium text-emerald-700" : "text-slate-700"}>
        {paid
          ? `Paid ✓ ${money(inv!.totalCents)}.`
          : clearing
            ? "Bank payment started. It clears in up to 4 business days; the permit stays issued."
            : gaveUp
              ? "No payment yet. They can pay later from the email."
              : `Waiting for payment of ${inv ? money(inv.balanceCents) : "the invoice"}…`}
      </span>
      {!paid && canResend && (
        <button type="button" className="text-sm underline text-slate-600" onClick={() => void resend()}>
          Resend the invoice email
        </button>
      )}
    </div>
  );
}
