import { useEffect, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router";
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
import { Link } from "react-router";
import { usePermitChoice } from "../permitform/usePermitChoice";
import { PermitChoice } from "../permitform/PermitChoice";
import { ChosenCustomer, CustomerSearch } from "../people/CustomerPicker";
import NewPersonForm from "../people/NewPersonForm";
import { personLabel } from "../people/display";
import { InvoiceWatch } from "../invoice/InvoiceWatch";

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
  const presetCustomerId = params.get("customer");
  const [presetVessel, setPresetVessel] = useState(params.get("vessel"));
  const [presetCustomerError, setPresetCustomerError] = useState(false);

  // 1. Customer: an existing one, or a new one.
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [customer, setCustomer] = useState<AdminUser | null>(null);
  // "+ New customer": the shared New person form, started from what was typed in the search.
  const [newSeed, setNewSeed] = useState<{ email?: string; phone?: string } | null>(null);

  // 2. Permit: the shared choice, plus the permit number.
  const c = usePermitChoice({ mode: "admin", customerId: customer?.id, presetMooringId: params.get("mooring"), presetVesselId: presetVessel });
  const returnLink =
    presetVessel && customer && !c.vesselsLoading && !c.vesselPresetError && c.customerVessels.some((v) => v.id === presetVessel)
      ? { to: `/console/vessels/${encodeURIComponent(presetVessel)}`, label: "Back to vessel" }
      : !presetVessel && presetCustomerId && customer?.id === presetCustomerId && !presetCustomerError
        ? { to: `/console/users/${encodeURIComponent(presetCustomerId)}`, label: "Back to person" }
        : undefined;

  function chooseCustomer(next: AdminUser | null) {
    setPresetVessel(null);
    setPresetCustomerError(false);
    setCustomer(next);
  }
  const [permitNumber, setPermitNumber] = useState("");
  const numberTouched = useRef(false);
  const [specialConditions, setSpecialConditions] = useState("");

  // 3. Payment.
  const [feeCents, setFeeCents] = useState<number | null>(null);
  const [payment, setPayment] = useState<Payment>("paid");
  // "Pay online now" sends the invoice by email. A customer with no email cannot get it, so the
  // choice is not offered, and a choice made for an earlier customer goes back to "Paid now".
  const customerHasEmail = !!customer?.email;
  useEffect(() => {
    if (customer && !customer.email && payment === "invoice") setPayment("paid");
  }, [customer, payment]);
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
  const [result, setResult] = useState<{ res: IssueResult; who: string; noEmail: boolean; type: string } | null>(null);
  const [quoteNonce, setQuoteNonce] = useState(0);

  useEffect(() => {
    void api.GET("/admin/users", { params: { query: { role: "all" } } }).then(({ data }) => {
      const list = data ?? [];
      setUsers(list);
      // Opened from a person's page: that customer is already chosen.
      const pre = params.get("customer");
      if (pre) {
        const chosen = list.find((x) => x.id === pre && x.status === "active") ?? null;
        setCustomer(chosen);
        setPresetCustomerError(!chosen);
      }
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

  function startNew(seed: { email?: string; phone?: string }) {
    setCustomer(null);
    setNewSeed(seed);
  }

  function reset(keepCustomer: boolean) {
    // "Another permit for …" keeps the customer, even one created a moment ago.
    setResult(null);
    if (!keepCustomer) {
      setCustomer(null);
      setNewSeed(null);
    }
    c.resetPlace();
    setSpecialConditions("");
    setReference("");
    numberTouched.current = false;
    setPermitNumber("");
    setQuoteNonce((n) => n + 1); // re-quote for the next number
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || presetCustomerError || c.missing() || !permitNumber.trim() || !customer) return;
    if ([...specialConditions.trim()].length > 5000) {
      const msg = "Special conditions must be 5000 characters or fewer.";
      setErrorField("specialConditions");
      setErrorMessage(msg);
      flash.error(msg);
      return;
    }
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
    if (specialConditions.trim()) body.specialConditions = specialConditions.trim();
    body.customerUserId = customer.id;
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
    setResult({ res: data, who: personLabel(customer), noEmail: !customer.email, type: c.type?.name ?? "Permit" });
    if (data.payment === "failed") flash.error(data.message ?? "The payment was not recorded.");
  }

  if (result) return <IssueDone result={result} brand={brand} onAnother={reset} returnLink={returnLink} />;

  const needCustomer = !customer;
  const choiceMissing = c.missing();
  const canIssue = !needCustomer && !choiceMissing && !presetCustomerError && !!permitNumber.trim() && !busy;
  const errBorder = (f: string) => (errorField === f ? "border-red-500 ring-1 ring-red-300" : "border-slate-300");
  const input = "w-full rounded-lg border px-3 py-2 text-sm";
  const type = c.type;

  return (
    <PageShell title="Issue a permit" subtitle="Sign a customer up in person: choose or add them, choose the permit, take the payment." maxWidth="max-w-3xl" backLink={returnLink}>
      {presetCustomerError && <p role="alert" className="mb-3 text-sm text-red-700">The linked customer is unavailable. Choose an active customer.</p>}
      {c.vesselPresetError && <div className="mb-3 space-y-2 text-sm text-red-700"><p role="alert">The linked vessel is unavailable for this customer. Choose a vessel.</p><Button variant="secondary" size="sm" onClick={() => setPresetVessel(null)}>Clear vessel preset</Button></div>}
      <form onSubmit={(e) => void submit(e)} className="space-y-5">
        <FormStep n={1} title="Customer">
          {customer ? (
            <ChosenCustomer customer={customer} onChange={() => chooseCustomer(null)} />
          ) : newSeed ? (
            <div className="space-y-2">
              <NewPersonForm
                embedded
                hideAccount
                seed={newSeed}
                onCreated={(person) => { setNewSeed(null); chooseCustomer(person); }}
                onCancel={() => setNewSeed(null)}
              />
            </div>
          ) : (
            <CustomerSearch users={users} brand={brand} onPick={chooseCustomer} onNew={(seed) => { setPresetVessel(null); setPresetCustomerError(false); startNew(seed); }} />
          )}
        </FormStep>

        <FormStep n={2} title="Permit">
          <PermitChoice
            c={c}
            brand={brand}
            errorField={errorField}
            errorMessage={errorMessage}
            onClearError={(f) => {
              if (errorField === f) {
                setErrorField(null);
                setErrorMessage(null);
              }
            }}
          >
            <label className="text-sm">
              <span className="mb-1 block text-slate-600">Permit number</span>
              <input
                className={`${input} ${errBorder("permitNumber")}`}
                value={permitNumber}
                onChange={(e) => {
                  numberTouched.current = true;
                  setPermitNumber(e.target.value);
                  if (errorField === "permitNumber") {
                    setErrorField(null);
                    setErrorMessage(null);
                  }
                }}
                aria-label="Permit number"
                placeholder="e.g. K-101"
              />
              {errorField === "permitNumber" && errorMessage && (
                <p role="alert" className="mt-1 text-xs text-red-600">{errorMessage}</p>
              )}
            </label>
          </PermitChoice>
          {type && (
            <label className="mt-4 block text-sm">
              <span className="mb-1 block text-slate-600">Special conditions (optional)</span>
              <textarea
                id="issue-specialConditions"
                rows={3}
                className={`${input} ${errBorder("specialConditions")}`}
                value={specialConditions}
                onChange={(e) => {
                  setSpecialConditions(e.target.value);
                  if (errorField === "specialConditions") {
                    setErrorField(null);
                    setErrorMessage(null);
                  }
                }}
                placeholder="Add conditions specific to this permit"
              />
              {errorField === "specialConditions" && errorMessage && (
                <p role="alert" className="mt-1 text-xs text-red-600">{errorMessage}</p>
              )}
            </label>
          )}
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
                  ...(customer && !customerHasEmail ? [] : [{ value: "invoice" as const, label: "Pay online now" }]),
                  { value: "waive", label: "No charge" },
                ]}
              />
              {customer && !customerHasEmail && (
                <p className="text-xs text-slate-500">This customer has no email, so "Pay online now" is not offered.</p>
              )}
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
              {payment === "invoice" && (!customer || customer.email) && (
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
function IssueDone({ result, brand, onAnother, returnLink }: { result: { res: IssueResult; who: string; noEmail: boolean; type: string }; brand: string; onAnother: (keepCustomer: boolean) => void; returnLink?: { to: string; label: string } }) {
  const { res, who, noEmail, type } = result;
  const settled: Record<string, string> = {
    paid: `Paid ${money(res.feeCents)}.`,
    invoice: noEmail
      ? `Invoice for ${money(res.feeCents)} created. Take the payment from the invoice.`
      : res.newCustomer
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
          {noEmail && <li>No email was sent. The customer has no email address.</li>}
          {!noEmail && res.newCustomer && res.payment !== "invoice" && <li>We created their account and emailed them a link to set a password.</li>}
          {res.conditional && <li>Their profile is incomplete, so the permit is conditional until they finish it.</li>}
          {!noEmail && !res.newCustomer && <li>The permit was emailed to them.</li>}
        </ul>
        {res.payment === "invoice" && res.invoiceId && <InvoiceWatch invoiceId={res.invoiceId} canResend={!res.newCustomer && !noEmail} />}
        <div className="mt-4 flex flex-wrap gap-2">
          {returnLink && <Link className="rounded-lg border bg-white px-3 py-2 text-sm text-slate-700" to={returnLink.to}>{returnLink.label}</Link>}
          <Link to={`/console/permits/${res.permitNumber || res.applicationId}`} className="rounded-lg px-3 py-2 text-sm font-medium text-white" style={{ background: brand }}>
            Open the permit
          </Link>
          <Link to={`/console/users/${res.customerUserId}`} className="rounded-lg border bg-white px-3 py-2 text-sm text-slate-700">
            Open the customer
          </Link>
          {res.invoiceId && res.payment !== "waived" && (
            <Link to={`/console/invoices/${res.invoiceId}`} className="rounded-lg border bg-white px-3 py-2 text-sm text-slate-700">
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
