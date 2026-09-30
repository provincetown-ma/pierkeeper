import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { useFormErrors, FieldError } from "../lib/formErrors";
import { PageShell } from "../ui/PageShell";
import { BankOnboarding } from "../ui/BankOnboarding";
import { Button } from "../ui/Button";
import { SaveButton } from "../ui/SaveButton";
import { TextField } from "../ui/TextField";
import { GLCodeSelect } from "../ui/GLCodeSelect";
import { friendlyRequirements } from "../lib/stripeRequirements";

type GLCode = components["schemas"]["GLCode"];
type FinanceStatus = components["schemas"]["FinanceStatus"];
type FinanceSettings = components["schemas"]["FinanceSettings"];

// bp/cents <-> display units for the convenience-fee form.
const bpToPercent = (bp: number) => String(bp / 100);
const percentToBp = (v: string) => Math.round(parseFloat(v || "0") * 100);
const centsToDollarStr = (c: number) => (c / 100).toFixed(2);
const dollarStrToCents = (v: string) => Math.round(parseFloat(v || "0") * 100);

// The Finances setup page: Stripe Connect onboarding status, the GL-code registry,
// and the convenience-fee policy. (Reports join this page in a later slice.)
export default function AdminFinances() {
  usePageTitle("Finances");
  const flash = useFlash();
  const fe = useFormErrors();
  const [onboarding, setOnboarding] = useState<components["schemas"]["ConnectResponse"] | null>(null);

  const [status, setStatus] = useState<FinanceStatus | null>(null);
  const [codes, setCodes] = useState<GLCode[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [requestingBank, setRequestingBank] = useState(false);

  // Add-row state (GL registry).
  const [newCode, setNewCode] = useState("");
  const [newDesc, setNewDesc] = useState("");

  // Convenience-fee form state (display units).
  const [feeMode, setFeeMode] = useState<"absorb" | "pass_through">("absorb");
  const [feePercent, setFeePercent] = useState(bpToPercent(290));
  const [feeFixed, setFeeFixed] = useState(centsToDollarStr(30));
  const [feeGlCodeId, setFeeGlCodeId] = useState<string | null>(null);
  const [achPercent, setAchPercent] = useState(bpToPercent(80));
  const [achFixed, setAchFixed] = useState(centsToDollarStr(0));
  const [achCap, setAchCap] = useState(centsToDollarStr(500));
  // The most the town covers per payment in absorb mode. Blank = it covers the whole fee
  // (sent as null); "0" = it covers nothing. The two are different rules.
  const [contributionCap, setContributionCap] = useState("");
  // The last values the server accepted. The Save button compares against these, so it
  // can say "nothing to save" instead of leaving the form looking unchanged after a flash
  // has faded.
  const [savedFee, setSavedFee] = useState("");
  const [savingFee, setSavingFee] = useState(false);
  const feeSnapshot = [feeMode, feePercent, feeFixed, feeGlCodeId ?? "", achPercent, achFixed, achCap, contributionCap].join("|");
  // The payer can be charged a fee line in pass-through, or in absorb with a cap.
  const payerMayPayFee = feeMode === "pass_through" || contributionCap.trim() !== "";
  const feeDirty = savedFee !== "" && feeSnapshot !== savedFee;

  const load = useCallback(async () => {
    const [st, gl, fs] = await Promise.all([
      api.GET("/admin/finance/status"),
      api.GET("/admin/gl-codes"),
      api.GET("/admin/finance-settings"),
    ]);
    if (!st.response.ok || !gl.response.ok || !fs.response.ok) {
      setLoadError(true);
      setLoaded(true);
      return;
    }
    setStatus(st.data ?? null);
    setCodes(gl.data ?? []);
    const s = fs.data as FinanceSettings | undefined;
    if (s) {
      setFeeMode(s.convenienceFeeMode);
      setFeePercent(bpToPercent(s.convenienceFeePercentBp));
      setFeeFixed(centsToDollarStr(s.convenienceFeeFixedCents));
      setFeeGlCodeId(s.convenienceFeeGlCodeId ?? null);
      const cap = s.contributionCapCents == null ? "" : centsToDollarStr(s.contributionCapCents);
      setAchPercent(bpToPercent(s.achFeePercentBp));
      setAchFixed(centsToDollarStr(s.achFeeFixedCents));
      setAchCap(centsToDollarStr(s.achFeeCapCents));
      setContributionCap(cap);
      setSavedFee(
        [
          s.convenienceFeeMode,
          bpToPercent(s.convenienceFeePercentBp),
          centsToDollarStr(s.convenienceFeeFixedCents),
          s.convenienceFeeGlCodeId ?? "",
          bpToPercent(s.achFeePercentBp),
          centsToDollarStr(s.achFeeFixedCents),
          centsToDollarStr(s.achFeeCapCents),
          cap,
        ].join("|"),
      );
    } else {
      // No row yet: the form holds the server's defaults, so it starts clean too.
      setSavedFee([feeMode, feePercent, feeFixed, feeGlCodeId ?? "", achPercent, achFixed, achCap, contributionCap].join("|"));
    }
    setLoaded(true);
  }, []);

  const connect = useCallback(async (contactEmail?: string) => {
    setConnecting(true);
    try {
      // Only the first call creates the account and carries the contact email; the
      // embedded component refreshes its session against the account that exists.
      const { data, response } = await api.POST("/admin/finance/connect", contactEmail ? { body: { contactEmail } } : {});
      if (response.status === 503) {
        flash.error("Online payments aren't configured on the server yet.");
        return;
      }
      if (response.status === 400) {
        flash.error("Enter a valid email address for the municipality's Stripe account.");
        return;
      }
      if (response.status === 409) {
        flash.error("Stripe may have created this account, but Harbor Master couldn't confirm it. Contact support before trying again.");
        return;
      }
      if (!response.ok || !data?.clientSecret || !data.publishableKey) throw new Error("unavailable");
      setOnboarding(data);
    } catch {
      flash.error("Couldn't start bank account setup. Please try again.");
    } finally { setConnecting(false); }
  }, [flash]);

  // Disconnect is the repair for a municipality that connected with the wrong contact
  // email. The email becomes the Stripe sign-in identity and cannot be changed, so
  // without this the only way back is a manual change to the database.
  const disconnect = useCallback(async () => {
    if (!window.confirm(
      "Disconnect this municipality's Stripe account?\n\n" +
      "The Stripe account is not deleted. It stays at Stripe and this municipality stops " +
      "using it. You can then connect again with a different email address.",
    )) return;
    await apiCall(() => api.POST("/admin/finance/disconnect", {}), {
      flash,
      success: "Disconnected. You can connect again with a different email address.",
      onSuccess: () => { setOnboarding(null); void load(); },
    });
  }, [flash, load]);

  // Ask Stripe to add bank (ACH) payments to the municipality's account, and turn bank
  // ON in the account's own Stripe payment settings. New accounts request the capability
  // at creation; any account may need the setting switched on. A repeat is safe.
  const requestBankPayments = useCallback(async () => {
    setRequestingBank(true);
    try {
      await apiCall(() => api.POST("/admin/finance/bank-payments", {}), {
        flash,
        onSuccess: (data) => {
          if (!data) return;
          setStatus(data);
          flash.success(data.canAcceptBankPayments
            ? "Bank payments are on. Boaters can pay by bank."
            : "Bank payments requested. Stripe reviews the request.");
        },
      });
    } finally { setRequestingBank(false); }
  }, [flash]);

  useEffect(() => { void load(); }, [load]);

  // The combobox's inline create (shared with the fee form below).
  const createGLCode = useCallback(
    async (code: string): Promise<GLCode | null> => {
      const { data, response } = await api.POST("/admin/gl-codes", { body: { code } });
      if (!response.ok || !data) {
        flash.error("Couldn't create that GL code.");
        return null;
      }
      setCodes((prev) => (prev.some((c) => c.id === data.id) ? prev : [...prev, data].sort((a, b) => a.code.localeCompare(b.code))));
      return data;
    },
    [flash],
  );

  async function addCode(e: FormEvent) {
    e.preventDefault();
    fe.clearField("newCode");
    if (!newCode.trim()) {
      fe.setFieldError("newCode", "Enter a code.");
      return;
    }
    await apiCall(() => api.POST("/admin/gl-codes", { body: { code: newCode.trim(), description: newDesc.trim() || undefined } }), {
      flash,
      success: "GL code added.",
      errors: { 400: "Enter a valid code." },
      onSuccess: () => {
        setNewCode("");
        setNewDesc("");
        void load();
      },
    });
  }

  async function updateCode(id: string, body: { code?: string; description?: string; active?: boolean }) {
    await apiCall(() => api.PUT("/admin/gl-codes/{id}", { params: { path: { id } }, body }), {
      flash,
      errors: { 409: "That code already exists.", 400: "Enter a valid code." },
      onSuccess: () => void load(),
    });
  }

  async function saveFee(e: FormEvent) {
    e.preventDefault();
    fe.clearField("feeGlCode");
    const percentBp = percentToBp(feePercent);
    const fixedCents = dollarStrToCents(feeFixed);
    const achPercentBp = percentToBp(achPercent);
    const achFixedCents = dollarStrToCents(achFixed);
    const achCapCents = dollarStrToCents(achCap);
    const capCents = contributionCap.trim() === "" ? null : dollarStrToCents(contributionCap);
    if (payerMayPayFee && !feeGlCodeId) {
      fe.setFieldError("feeGlCode", "Choose a GL code for the fee the payer covers.");
      flash.error("Choose a GL code for the fee the payer covers.");
      return;
    }
    const amounts = [percentBp, fixedCents, achPercentBp, achFixedCents, achCapCents, capCents ?? 0];
    if (amounts.some((n) => Number.isNaN(n) || n < 0)) {
      flash.error("Enter a valid fee (0 or more).");
      return;
    }
    setSavingFee(true);
    await apiCall(
      () =>
        api.PUT("/admin/finance-settings", {
          body: {
            convenienceFeeMode: feeMode,
            convenienceFeePercentBp: percentBp,
            convenienceFeeFixedCents: fixedCents,
            convenienceFeeGlCodeId: payerMayPayFee ? feeGlCodeId : null,
            achFeePercentBp: achPercentBp,
            achFeeFixedCents: achFixedCents,
            achFeeCapCents: achCapCents,
            contributionCapCents: capCents,
          },
        }),
      {
        flash,
        success: "Convenience fee saved.",
        onSuccess: () => setSavedFee(feeSnapshot),
      },
    );
    setSavingFee(false);
  }

  const statusLine = (st: FinanceStatus) => {
    if (!st.configured)
      return <p className="text-sm text-slate-500">Online payments aren't configured on the server yet. Set the Stripe keys to enable card payments.</p>;
    const onboardingButton = (label: string) => (
      <Button type="button" onClick={() => void connect()} disabled={connecting}>
        {connecting ? "Starting…" : label}
      </Button>
    );
    if (st.readiness === "not_connected") return <ConnectForm connecting={connecting} onConnect={connect} />;
    // The town may collect, but Stripe is not yet sending the money to the bank. Say so,
    // or a treasurer reasonably assumes the takings are arriving.
    const payoutsWaiting = st.canAcceptPayments && st.payoutsStatus !== "active" && (
      <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
        You can take card payments now. Stripe is not yet sending the money to the
        municipality's bank account, so payments collect in the municipality's Stripe
        balance. Stripe transfers the balance once it finishes enabling payouts.
      </p>
    );

    // What Stripe still needs, in words a treasurer can act on. Stripe names each item
    // with a machine code and often repeats one task across several codes (a birth date
    // arrives as day, month and year), so translate and collapse before showing anything.
    const tasks = friendlyRequirements((st.requirements ?? []).map((r) => r.description));
    // Stripe's own reason, when it gave one. This is the only explanation available of a
    // form that will not move on: we cannot read inside Stripe's iframe.
    const reasons = (st.requirements ?? []).map((r) => r.error).filter(Boolean) as string[];
    const outstanding = tasks.length > 0 && (
      <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 space-y-3">
        <p className="text-sm font-semibold text-amber-900">
          Stripe still needs {tasks.length === 1 ? "one thing" : `${tasks.length} things`} from the municipality
        </p>
        <ul className="space-y-2">
          {tasks.map((t) => (
            <li key={t.key} className="text-sm text-amber-900">
              <span className="font-medium">{t.label}</span>
              {t.hint && <span className="block text-xs text-amber-800">{t.hint}</span>}
            </li>
          ))}
        </ul>
        {reasons.length > 0 && (
          <div className="text-xs text-amber-900">
            <p className="font-medium">Stripe says:</p>
            <ul className="list-disc pl-4">
              {reasons.map((r, i) => <li key={i}>{r}</li>)}
            </ul>
          </div>
        )}
        <p className="text-xs text-amber-800">
          Enter these in the Stripe form on this page. If the form will not move on, one of
          these items is the reason.
        </p>
      </div>
    );

    // Offered in every connected state. A municipality that cannot finish onboarding is
    // exactly the one that needs to start again.
    const startOver = (
      <p className="text-xs text-slate-500 pt-2">
        Connected with the wrong email address?{" "}
        <button type="button" className="underline" onClick={() => void disconnect()}>
          Disconnect and start over
        </button>
      </p>
    );
    // Every branch below is a connected state, so each one offers the repair.
    const content = (() => {
    if (st.readiness === "action_required")
      return (
        <div className="space-y-3">
          <p className="text-sm text-amber-700">
            {st.canAcceptPayments
              ? "Payments are active, but Stripe needs additional information from the municipality."
              : "Stripe needs more information before the municipality can accept and receive payments."}
          </p>
          {onboardingButton("Provide Stripe details")}
        </div>
      );
    if (st.readiness === "pending")
      return (
        <p className="text-sm text-amber-700">
          Stripe is checking the municipality's details. This usually takes a few minutes,
          and can take longer. Nothing is needed from you. Payments start once Stripe
          finishes.
        </p>
      );
    if (st.readiness === "restricted")
      // With nothing outstanding there is no form to fill in, so do not send the
      // administrator looking for one.
      return st.canAcceptPayments ? (
        // Only payouts are held. The collecting side works, so this is not an alarm.
        <p className="text-sm text-amber-700">
          Stripe has not enabled payouts to the municipality's bank account yet. Card
          payments work, and the money is held in the municipality's Stripe balance.
        </p>
      ) : st.requirementsDue === 0 ? (
        <div className="space-y-3">
          <p className="text-sm text-red-700">
            Stripe has stopped card payments for this municipality, and has not asked for
            anything further. Contact Stripe support to find out why.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-red-700">Stripe has stopped card payments or payouts. Provide what Stripe asks for below.</p>
          {onboardingButton("Continue Stripe setup")}
        </div>
      );
    if (st.readiness === "unsupported")
      return <p className="text-sm text-red-700">Stripe can't support this account's current business or country details. Contact Stripe support.</p>;
    if (st.readiness === "closed")
      return <p className="text-sm text-red-700">This Stripe account is closed and can't accept payments.</p>;
    if (st.readiness === "ready")
      return (
        <div className="space-y-3">
          <p className="text-sm text-emerald-700 font-medium">Ready to accept payments ✓</p>
          {st.futureRequirementsDue > 0 && (
            <>
              <p className="text-sm text-amber-700">Stripe will need additional information in the future. Review it before it becomes due.</p>
              {onboardingButton("Review future Stripe requirements")}
            </>
          )}
        </div>
      );
    return <p className="text-sm text-slate-500">Stripe account status is temporarily unavailable. Try again shortly.</p>;
    })();
    // Bank (ACH) payments are an extra beside cards. They never change the card
    // readiness above.
    const bankLine = st.readiness !== "closed" && (
      <div className="rounded-lg border border-slate-200 p-3 space-y-2">
        <p className="text-sm font-medium text-slate-800">Bank payments (ACH)</p>
        {st.bankPaymentsStatus === "active" && st.bankMethodEnabled ? (
          <p className="text-sm text-emerald-700">Boaters can pay by bank ✓</p>
        ) : st.bankPaymentsStatus === "active" ? (
          // Stripe approved bank payments, but the municipality's own Stripe settings have
          // the method off, so Stripe would refuse every bank payment.
          <>
            <p className="text-sm text-amber-700">
              Bank payments are approved, but they are turned off in the municipality's Stripe
              settings. Press Enable bank payments to turn them on.
            </p>
            <Button type="button" onClick={() => void requestBankPayments()} disabled={requestingBank}>
              {requestingBank ? "Requesting…" : "Enable bank payments"}
            </Button>
          </>
        ) : st.bankPaymentsStatus === "pending" ? (
          <p className="text-sm text-amber-700">Stripe is reviewing bank payments. Nothing is needed from you.</p>
        ) : st.bankPaymentsStatus === "restricted" ? (
          <p className="text-sm text-amber-700">
            Stripe needs more information before boaters can pay by bank.
          </p>
        ) : st.bankPaymentsStatus === "unsupported" ? (
          <p className="text-sm text-red-700">Stripe can't offer bank payments for this account.</p>
        ) : (
          <Button type="button" onClick={() => void requestBankPayments()} disabled={requestingBank}>
            {requestingBank ? "Requesting…" : "Enable bank payments"}
          </Button>
        )}
        <p className="text-xs text-slate-500">
          Bank payments also need "US bank account" turned on in the platform's Stripe Dashboard.
        </p>
      </div>
    );
    return (
      <div className="space-y-3">
        {content}
        {bankLine}
        {payoutsWaiting}
        {outstanding}
        {startOver}
      </div>
    );
  };

  return (
    <PageShell
      title="Finances"
      subtitle="Online payments, the GL-code registry your revenue reports group by, and the processing fees for card and bank."
      backLink={{ to: "/", label: "Back to map" }}
      maxWidth="max-w-3xl"
    >
      {!loaded ? (
        <p className="text-slate-400 text-sm">Loading…</p>
      ) : loadError ? (
        <p className="text-slate-400 text-sm">Couldn't load the finance settings. Please try again.</p>
      ) : (
        <div className="space-y-6">
          <section className="rounded-xl border bg-white p-5 space-y-3">
            <h2 className="font-semibold text-slate-800">Online payments</h2>
            {onboarding ? (
              <BankOnboarding
                session={onboarding}
                // Only meaningful once the account exists and has been onboarded; during
                // first-time setup Stripe renders nothing and logs a notice per query.
                showNotifications={!!status?.connected && status.readiness !== "not_connected"}
                onExit={() => { setOnboarding(null); void load(); }}
              />
            ) : status && statusLine(status)}
          </section>

          <section className="rounded-xl border bg-white p-5 space-y-4">
            <h2 className="font-semibold text-slate-800">GL codes</h2>
            <p className="text-sm text-slate-500">
              The accounting codes revenue is booked to. Permit types and fees pick from this list; renaming a
              code here updates every permit type that uses it (past charges keep the code they were billed under).
            </p>
            {codes.length === 0 ? (
              <p className="text-sm text-slate-400">No GL codes yet.</p>
            ) : (
              <ul className="divide-y">
                {codes.map((c) => (
                  <li key={c.id} className="py-2 flex items-center gap-3">
                    <span className={`font-mono text-sm w-40 shrink-0 ${c.active ? "text-slate-800" : "text-slate-400 line-through"}`}>{c.code}</span>
                    <input
                      className="flex-1 rounded-md border border-slate-200 px-2 py-1 text-sm"
                      defaultValue={c.description}
                      placeholder="Description"
                      aria-label={`Description for ${c.code}`}
                      onBlur={(e) => {
                        const v = e.target.value.trim();
                        if (v !== c.description) void updateCode(c.id, { description: v });
                      }}
                    />
                    <label className="flex items-center gap-1.5 text-sm text-slate-600">
                      <input
                        type="checkbox"
                        aria-label={`Active — ${c.code}`}
                        checked={c.active}
                        onChange={(e) => void updateCode(c.id, { active: e.target.checked })}
                      />
                      Active
                    </label>
                  </li>
                ))}
              </ul>
            )}
            <form onSubmit={addCode} className="flex items-start gap-2 pt-2 border-t">
              <div className="w-40 shrink-0">
                <input
                  className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm font-mono"
                  placeholder="New code"
                  value={newCode}
                  onChange={(e) => {
                    fe.clearField("newCode");
                    setNewCode(e.target.value);
                  }}
                />
                <FieldError msg={fe.errors.newCode} />
              </div>
              <input
                className="flex-1 rounded-md border border-slate-300 px-2 py-1.5 text-sm"
                placeholder="Description (optional)"
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
              />
              <Button type="submit">Add</Button>
            </form>
          </section>

          <section className="rounded-xl border bg-white p-5 space-y-4">
            <h2 className="font-semibold text-slate-800">Convenience fee</h2>
            <p className="text-sm text-slate-500">
              Online payments cost the town a processing fee, for card and for bank transfer. The town can
              cover it, or pass it through to the payer as a line item at online checkout (paying by check or
              cash never carries the fee).
            </p>
            <form onSubmit={saveFee} className="space-y-4">
              <label className="flex items-start gap-2 text-sm text-slate-700">
                <input type="radio" name="feeMode" className="mt-0.5" checked={feeMode === "absorb"} onChange={() => setFeeMode("absorb")} />
                <span>
                  <span className="font-medium">The municipality covers it</span> — boaters pay face value, up to any
                  limit you set.
                </span>
              </label>
              {feeMode === "absorb" && (
                <div className="pl-6 space-y-1">
                  <label className="block max-w-xs">
                    <span className="block text-sm text-slate-600 mb-1">
                      Cover processing fees up to ($) per payment
                    </span>
                    <input
                      aria-label="Cover processing fees up to"
                      className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                      inputMode="decimal"
                      placeholder="Leave blank to cover them all"
                      value={contributionCap}
                      onChange={(e) => setContributionCap(e.target.value)}
                    />
                  </label>
                  <p className="text-xs text-slate-500">
                    Leave blank to cover them all. Above the cap, the payer covers the rest. Each payer sees their
                    share for card and bank before choosing.
                  </p>
                </div>
              )}
              <label className="flex items-start gap-2 text-sm text-slate-700">
                <input type="radio" name="feeMode" className="mt-0.5" checked={feeMode === "pass_through"} onChange={() => setFeeMode("pass_through")} />
                <span>
                  <span className="font-medium">Pass it through to the payer</span> — an extra checkout line item.
                </span>
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <label className="block">
                  <span className="block text-sm text-slate-600 mb-1">Card fee percent (%)</span>
                  <input
                    aria-label="Card fee percent"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                    inputMode="decimal"
                    value={feePercent}
                    onChange={(e) => setFeePercent(e.target.value)}
                  />
                </label>
                <label className="block">
                  <span className="block text-sm text-slate-600 mb-1">Card fee fixed part ($)</span>
                  <input
                    aria-label="Card fee fixed part"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                    inputMode="decimal"
                    value={feeFixed}
                    onChange={(e) => setFeeFixed(e.target.value)}
                  />
                </label>
                <div />
                <label className="block">
                  <span className="block text-sm text-slate-600 mb-1">Bank fee percent (%)</span>
                  <input
                    aria-label="Bank fee percent"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                    inputMode="decimal"
                    value={achPercent}
                    onChange={(e) => setAchPercent(e.target.value)}
                  />
                </label>
                <label className="block">
                  <span className="block text-sm text-slate-600 mb-1">Bank fee fixed part ($)</span>
                  <input
                    aria-label="Bank fee fixed part"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                    inputMode="decimal"
                    value={achFixed}
                    onChange={(e) => setAchFixed(e.target.value)}
                  />
                </label>
                <label className="block">
                  <span className="block text-sm text-slate-600 mb-1">Bank fee cap ($)</span>
                  <input
                    aria-label="Bank fee cap"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                    inputMode="decimal"
                    value={achCap}
                    onChange={(e) => setAchCap(e.target.value)}
                  />
                </label>
              </div>
              {payerMayPayFee && (
                <div>
                  <span className="block text-sm text-slate-600 mb-1">Fee GL code</span>
                  <GLCodeSelect
                    id="fin-feeGlCode"
                    codes={codes}
                    value={feeGlCodeId}
                    onChange={(id) => {
                      fe.clearField("feeGlCode");
                      setFeeGlCodeId(id);
                    }}
                    onCreate={createGLCode}
                    error={fe.errors.feeGlCode}
                  />
                  <FieldError msg={fe.errors.feeGlCode} />
                </div>
              )}
              <SaveButton dirty={feeDirty} busy={savingFee} label="Save convenience fee" />
            </form>
          </section>
        </div>
      )}
    </PageShell>
  );
}

// ConnectForm collects the municipality's Stripe contact email before the account is
// created. It starts EMPTY on purpose and is never defaulted from the signed-in admin:
// this address becomes the town's Stripe sign-in identity, is frozen onto the account,
// and cannot be changed from Harbor Master afterward — so whoever sets payments up makes
// a deliberate choice (typically a shared finance@ address that outlives one employee).
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function ConnectForm({ connecting, onConnect }: { connecting: boolean; onConnect: (email: string) => void | Promise<void> }) {
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const trimmed = email.trim();
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        // Presentational only — the server re-validates and is the source of truth.
        if (!EMAIL_RE.test(trimmed)) {
          setError("Enter a valid email address.");
          return;
        }
        setError("");
        void onConnect(trimmed);
      }}
    >
      <p className="text-sm text-slate-600">
        Connect the municipality's bank account so boaters can pay online. Stripe collects the bank
        details and identity information; funds settle directly to the town's account.
      </p>
      <TextField
        label="Municipality's Stripe email"
        id="stripe-contact-email"
        type="email"
        name="email"
        autoComplete="off"
        placeholder="finance@yourtown.gov"
        value={email}
        error={error}
        onChange={(e) => { setEmail(e.target.value); if (error) setError(""); }}
      />
      <p className="text-xs text-slate-500 -mt-2">
        This becomes the sign-in for the municipality's Stripe account and <strong>can't be changed
        from Harbor Master later</strong>. Use a shared municipal address (for example
        finance@yourtown.gov) rather than one person's — whoever owns it controls the town's
        payment account.
      </p>
      <Button type="submit" disabled={connecting}>
        {connecting ? "Starting…" : "Connect bank account"}
      </Button>
    </form>
  );
}
