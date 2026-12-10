import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverField, serverMessage } from "../lib/apiCall";
import { formatMoment } from "../lib/format";
import { useFormErrors, fieldBorder, FieldError } from "../lib/formErrors";
import { useAutosave } from "../lib/useAutosave";
import { PageShell } from "../ui/PageShell";
import { useAuth } from "../auth/AuthProvider";
import { isTownAdmin } from "../auth/permissions";
import { BankOnboarding } from "../ui/BankOnboarding";
import { Button } from "../ui/Button";
import { RestoreConflictDialog, type RestoreConflict } from "../ui/RestoreConflictDialog";
import { SaveStatus } from "../ui/SaveStatus";
import { Tabs } from "../ui/Tabs";
import { TextField } from "../ui/TextField";
import { GLCodeSelect } from "../ui/GLCodeSelect";
import { friendlyRequirements } from "../lib/stripeRequirements";

type GLCode = components["schemas"]["GLCode"];
type FinanceStatus = components["schemas"]["FinanceStatus"];
type FinanceSettings = components["schemas"]["FinanceSettings"];

type FeeDraft = {
  feeMode: "absorb" | "pass_through";
  feePercent: string;
  feeFixed: string;
  feeGlCodeId: string | null;
  achPercent: string;
  achFixed: string;
  achCap: string;
  contributionCap: string;
};

// bp/cents <-> display units for the convenience-fee form.
const bpToPercent = (bp: number) => String(bp / 100);
const percentToBp = (v: string) => Math.round(Number(v.trim() || "0") * 100);
const centsToDollarStr = (c: number) => (c / 100).toFixed(2);
const dollarStrToCents = (v: string) => Math.round(Number(v.trim() || "0") * 100);

function parseNonNegNumber(raw: string, allowEmpty: boolean): number | null | "invalid" {
  const t = raw.trim();
  if (t === "") return allowEmpty ? null : "invalid";
  const n = Number(t);
  if (Number.isNaN(n) || !Number.isFinite(n) || n < 0) return "invalid";
  return n;
}

function snapshotFee(d: FeeDraft): string {
  return [d.feeMode, d.feePercent, d.feeFixed, d.feeGlCodeId ?? "", d.achPercent, d.achFixed, d.achCap, d.contributionCap].join("|");
}

// The Finances setup page: Stripe Connect onboarding status, the GL-code registry,
// and the convenience-fee policy. (Reports join this page in a later slice.)
export default function AdminFinances() {
  usePageTitle("Finances");
  const brand = useBrand();
  const { me } = useAuth();
  const flash = useFlash();
  const fe = useFormErrors();
  const [onboarding, setOnboarding] = useState<components["schemas"]["ConnectResponse"] | null>(null);

  const [status, setStatus] = useState<FinanceStatus | null>(null);
  const [codes, setCodes] = useState<GLCode[]>([]);
  const [glView, setGlView] = useState<"active" | "archived">("active");
  const [archivedCodes, setArchivedCodes] = useState<GLCode[] | null>(null);
  const [restoreConflict, setRestoreConflict] = useState<RestoreConflict | null>(null);
  // The code whose Delete was clicked once; the second click deletes it.
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [requestingBank, setRequestingBank] = useState(false);

  // Add-row state (GL registry).
  const [newCode, setNewCode] = useState("");
  const [newDesc, setNewDesc] = useState("");

  // Convenience-fee form state (display units).
  const initialFee: FeeDraft = {
    feeMode: "absorb",
    feePercent: bpToPercent(290),
    feeFixed: centsToDollarStr(30),
    feeGlCodeId: null,
    achPercent: bpToPercent(80),
    achFixed: centsToDollarStr(0),
    achCap: centsToDollarStr(500),
    contributionCap: "",
  };
  const [feeMode, setFeeMode] = useState<"absorb" | "pass_through">(initialFee.feeMode);
  const [feePercent, setFeePercent] = useState(initialFee.feePercent);
  const [feeFixed, setFeeFixed] = useState(initialFee.feeFixed);
  const [feeGlCodeId, setFeeGlCodeId] = useState<string | null>(initialFee.feeGlCodeId);
  const [achPercent, setAchPercent] = useState(initialFee.achPercent);
  const [achFixed, setAchFixed] = useState(initialFee.achFixed);
  const [achCap, setAchCap] = useState(initialFee.achCap);
  // The most the town covers per payment in absorb mode. Blank = it covers the whole fee
  // (sent as null); "0" = it covers nothing. The two are different rules.
  const [contributionCap, setContributionCap] = useState(initialFee.contributionCap);
  const feeDraftRef = useRef<FeeDraft>(initialFee);
  const savedFeeRef = useRef("");
  // The payer can be charged a fee line in pass-through, or in absorb with a cap.
  const payerMayPayFee = feeMode === "pass_through" || contributionCap.trim() !== "";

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
    const isClean = savedFeeRef.current === "" || snapshotFee(feeDraftRef.current) === savedFeeRef.current;
    if (s) {
      const cap = s.contributionCapCents == null ? "" : centsToDollarStr(s.contributionCapCents);
      const next: FeeDraft = {
        feeMode: s.convenienceFeeMode,
        feePercent: bpToPercent(s.convenienceFeePercentBp),
        feeFixed: centsToDollarStr(s.convenienceFeeFixedCents),
        feeGlCodeId: s.convenienceFeeGlCodeId ?? null,
        achPercent: bpToPercent(s.achFeePercentBp),
        achFixed: centsToDollarStr(s.achFeeFixedCents),
        achCap: centsToDollarStr(s.achFeeCapCents),
        contributionCap: cap,
      };
      savedFeeRef.current = snapshotFee(next);
      if (isClean) {
        feeDraftRef.current = next;
        setFeeMode(next.feeMode);
        setFeePercent(next.feePercent);
        setFeeFixed(next.feeFixed);
        setFeeGlCodeId(next.feeGlCodeId);
        setAchPercent(next.achPercent);
        setAchFixed(next.achFixed);
        setAchCap(next.achCap);
        setContributionCap(next.contributionCap);
      }
    } else if (savedFeeRef.current === "") {
      // No row yet: the form holds the server's defaults, so it starts clean too.
      savedFeeRef.current = snapshotFee(feeDraftRef.current);
    }
    setLoaded(true);
  }, []);

  const loadArchivedCodes = useCallback(async () => {
    const { data, response } = await api.GET("/admin/gl-codes", { params: { query: { archived: true } } });
    if (!response.ok) {
      flash.error("Couldn't load archived GL codes.");
      setArchivedCodes([]);
      return;
    }
    setArchivedCodes(data ?? []);
  }, [flash]);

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
        flash.error("Stripe may have created this account, but PierKeeper couldn't confirm it. Contact support before trying again.");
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
            ? "Bank payments are on. Customers can pay by bank."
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
      // A 409 carries the server's reason: the code is taken, or an active permit type or
      // the fee setting still needs it. apiCall flashes it; reload to show the code unchanged.
      errors: { 400: "Enter a valid code." },
      onSuccess: () => void load(),
      onError: () => {
        void load();
        return false;
      },
    });
  }

  async function deleteCode(c: GLCode) {
    await apiCall(() => api.DELETE("/admin/gl-codes/{id}", { params: { path: { id: c.id } } }), {
      flash,
      success: `GL code ${c.code} deleted.`,
      onSuccess: () => {
        setConfirmDelete(null);
        void load();
        if (glView === "archived") void loadArchivedCodes();
      },
      // The server's message says what uses the code; apiCall flashes it.
      onError: () => {
        setConfirmDelete(null);
        return false;
      },
    });
  }

  async function restoreCode(c: GLCode) {
    const { data, error, response } = await api.POST("/admin/gl-codes/{id}/restore", { params: { path: { id: c.id } } });
    if (response.ok && data) {
      flash.success(`GL code ${data.code} restored.`);
      await Promise.all([load(), loadArchivedCodes()]);
      return;
    }
    const msg = serverMessage(error) ?? "Couldn't restore that GL code.";
    if (response.status === 400 && serverField(error) === "code") {
      setRestoreConflict({ id: c.id, currentValue: c.code, message: msg });
      return;
    }
    flash.error(msg);
  }

  async function restoreCodeWithRename(id: string, newCode: string): Promise<{ ok: true } | { ok: false; message: string }> {
    const { data, error, response } = await api.POST("/admin/gl-codes/{id}/restore", {
      params: { path: { id } },
      body: { code: newCode },
    });
    if (response.ok && data) {
      flash.success(`GL code ${data.code} restored.`);
      await Promise.all([load(), loadArchivedCodes()]);
      return { ok: true };
    }
    return { ok: false, message: serverMessage(error) ?? "Couldn't restore that GL code." };
  }

  const { setFieldError, clearField } = fe;

  const validateFee = useCallback((): boolean => {
    const d = feeDraftRef.current;
    let valid = true;
    const checks: Array<[keyof FeeDraft, string, boolean]> = [
      ["contributionCap", "Enter an amount of 0 or more, or leave it blank.", true],
      ["feePercent", "Enter a number that is 0 or more.", false],
      ["feeFixed", "Enter a number that is 0 or more.", false],
      ["achPercent", "Enter a number that is 0 or more.", false],
      ["achFixed", "Enter a number that is 0 or more.", false],
      ["achCap", "Enter a number that is 0 or more.", false],
    ];
    for (const [key, msg, allowEmpty] of checks) {
      if (parseNonNegNumber(String(d[key] ?? ""), allowEmpty) === "invalid") {
        setFieldError(key, msg);
        valid = false;
      }
    }
    const needsGl = d.feeMode === "pass_through" || d.contributionCap.trim() !== "";
    if (needsGl && !d.feeGlCodeId) {
      setFieldError("feeGlCode", "Choose a GL code for the fee the payer covers.");
      valid = false;
    }
    return valid;
  }, [setFieldError]);

  const saveFee = useCallback(async () => {
    const d = feeDraftRef.current;
    const snap = snapshotFee(d);
    if (savedFeeRef.current !== "" && snap === savedFeeRef.current) return { ok: true };
    const needsGl = d.feeMode === "pass_through" || d.contributionCap.trim() !== "";
    const capCents = d.contributionCap.trim() === "" ? null : dollarStrToCents(d.contributionCap);
    const res = await api.PUT("/admin/finance-settings", {
      body: {
        convenienceFeeMode: d.feeMode,
        convenienceFeePercentBp: percentToBp(d.feePercent),
        convenienceFeeFixedCents: dollarStrToCents(d.feeFixed),
        convenienceFeeGlCodeId: needsGl ? d.feeGlCodeId : null,
        achFeePercentBp: percentToBp(d.achPercent),
        achFeeFixedCents: dollarStrToCents(d.achFixed),
        achFeeCapCents: dollarStrToCents(d.achCap),
        contributionCapCents: capCents,
      },
    });
    if (!res.response.ok) {
      const msg = serverMessage(res.error) ?? "Could not save convenience fee.";
      if (serverField(res.error) === "convenienceFeeGlCodeId") {
        setFieldError("feeGlCode", msg);
        return { ok: false, error: "Could not save convenience fee." };
      }
      return { ok: false, error: msg };
    }
    savedFeeRef.current = snap;
    return { ok: true };
  }, [setFieldError]);

  const feeAutosave = useAutosave({
    save: saveFee,
    validate: validateFee,
  });

  function updateFeeNumberField(
    field: "contributionCap" | "feePercent" | "feeFixed" | "achPercent" | "achFixed" | "achCap",
    val: string,
    setter: (v: string) => void,
    allowEmpty = false,
  ) {
    feeDraftRef.current = { ...feeDraftRef.current, [field]: val };
    setter(val);
    if (parseNonNegNumber(val, allowEmpty) === "invalid") {
      setFieldError(
        field,
        allowEmpty ? "Enter an amount of 0 or more, or leave it blank." : "Enter a number that is 0 or more.",
      );
      return;
    }
    clearField(field);
    if (field === "contributionCap") {
      const needsGl = feeDraftRef.current.feeMode === "pass_through" || val.trim() !== "";
      if (!needsGl) clearField("feeGlCode");
      else if (!feeDraftRef.current.feeGlCodeId) {
        setFieldError("feeGlCode", "Choose a GL code for the fee the payer covers.");
        return;
      }
    }
    feeAutosave.schedule();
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

    // What Stripe still needs, in words a treasurer can act on. Stripe names each item
    // with a machine code and often repeats one task across several codes (a birth date
    // arrives as day, month and year), so translate and collapse before showing anything.
    const tasks = friendlyRequirements((st.requirements ?? []).map((r) => r.description));
    // Stripe's own reason, when it gave one. This is the only explanation available of a
    // form that will not move on: we cannot read inside Stripe's iframe.
    const reasons = (st.requirements ?? []).map((r) => r.error).filter(Boolean) as string[];
    // The button names the task. A question from Stripe support is not "details".
    const onlyQuestions = tasks.length > 0 && tasks.every((t) => t.key === "inquiry");
    const needsSomething =
      st.readiness === "action_required" || (st.readiness === "restricted" && st.requirementsDue > 0);

    // One summary: a pill and one sentence. The detail is in the checklist below it.
    const summary = (() => {
      switch (st.readiness) {
        case "action_required":
          return {
            pill: { label: "Action needed", cls: "bg-amber-100 text-amber-800" },
            text: st.canAcceptPayments
              ? "Payments are active, but Stripe needs additional information from the municipality."
              : "Stripe needs more information before the municipality can accept and receive payments.",
          };
        case "pending":
          return {
            pill: { label: "Checking", cls: "bg-sky-100 text-sky-800" },
            text: "Stripe is checking the municipality's details. This usually takes a few minutes, and can take longer. Nothing is needed from you. Payments start once Stripe finishes.",
          };
        case "restricted":
          return st.canAcceptPayments
            ? { pill: { label: "Payouts on hold", cls: "bg-amber-100 text-amber-800" }, text: "Card payments work. Stripe has not enabled payouts to the municipality's bank account yet." }
            : st.requirementsDue === 0
              ? { pill: { label: "Stopped", cls: "bg-red-100 text-red-700" }, text: "Stripe has stopped card payments for this municipality, and has not asked for anything further. Contact Stripe support to find out why." }
              : { pill: { label: "Stopped", cls: "bg-red-100 text-red-700" }, text: "Stripe has stopped card payments or payouts until it gets what it asks for below." };
        case "unsupported":
          return { pill: { label: "Not supported", cls: "bg-red-100 text-red-700" }, text: "Stripe can't support this account's current business or country details. Contact Stripe support." };
        case "closed":
          return { pill: { label: "Closed", cls: "bg-red-100 text-red-700" }, text: "This Stripe account is closed and can't accept payments." };
        case "ready":
          return { pill: { label: "Ready", cls: "bg-emerald-100 text-emerald-800" }, text: "Ready to accept payments ✓" };
        default:
          return { pill: null, text: "Stripe account status is temporarily unavailable. Try again shortly." };
      }
    })();

    // The checklist: each thing the municipality relies on, with its state. Only the task
    // box below asks for action, so nothing here competes with it.
    type Tone = "ok" | "wait" | "stop";
    const TONE: Record<Tone, string> = { ok: "text-emerald-700", wait: "text-amber-700", stop: "text-red-700" };
    const ICON: Record<Tone, string> = { ok: "✓", wait: "…", stop: "✕" };
    const row = (label: string, tone: Tone, state: string, note?: ReactNode, action?: ReactNode) => (
      <li key={label} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-2.5">
        <div className="min-w-0">
          <p className="text-sm font-medium text-slate-800">{label}</p>
          {note && <p className="text-xs text-slate-500">{note}</p>}
        </div>
        <div className="flex items-center gap-3">
          {action}
          <span className={`text-sm font-medium ${TONE[tone]}`}>
            <span aria-hidden="true">{ICON[tone]} </span>
            {state}
          </span>
        </div>
      </li>
    );
    const cardRow = st.canAcceptPayments
      ? row("Card payments", "ok", "Active")
      : st.cardPaymentsStatus === "pending"
        ? row("Card payments", "wait", "Stripe is reviewing")
        : row("Card payments", "stop", "Not active");
    // The town may collect, but Stripe is not yet sending the money to the bank. Say so,
    // or a treasurer reasonably assumes the takings are arriving.
    const payoutRow =
      st.payoutsStatus === "active"
        ? row("Payouts to the municipality's bank", "ok", "Active")
        : row(
            "Payouts to the municipality's bank",
            "wait",
            "Not yet",
            st.canAcceptPayments
              ? "Stripe is not yet sending the money to the municipality's bank account. Payments collect in the municipality's Stripe balance until Stripe enables payouts."
              : undefined,
          );
    // Bank (ACH) payments are an extra beside cards. They never change the card readiness.
    const enableBank = (
      <Button type="button" size="sm" variant="secondary" onClick={() => void requestBankPayments()} disabled={requestingBank}>
        {requestingBank ? "Requesting…" : "Enable bank payments"}
      </Button>
    );
    const bankRow =
      st.bankPaymentsStatus === "active" && st.bankMethodEnabled
        ? row("Bank payments (ACH)", "ok", "Active", "Customers can pay by bank ✓")
        : st.bankPaymentsStatus === "active"
          ? // Stripe approved bank payments, but the municipality's own Stripe settings have the
            // method off, so Stripe would refuse every bank payment.
            row("Bank payments (ACH)", "wait", "Turned off", "Bank payments are approved, but they are turned off in the municipality's Stripe settings.", enableBank)
          : st.bankPaymentsStatus === "pending"
            ? row("Bank payments (ACH)", "wait", "In review", "Stripe is reviewing bank payments. Nothing is needed from you.")
            : st.bankPaymentsStatus === "restricted"
              ? row("Bank payments (ACH)", "wait", "Needs information", "Stripe needs more information before customers can pay by bank.")
              : st.bankPaymentsStatus === "unsupported"
                ? row("Bank payments (ACH)", "stop", "Not available", "Stripe can't offer bank payments for this account.")
                : row("Bank payments (ACH)", "wait", "Off", "Let customers pay by bank transfer, with a lower fee than a card.", enableBank);

    // The one task, with its button INSIDE it: the button is there only while Stripe needs
    // something, and it is named after what Stripe needs.
    const taskBox = needsSomething && (
      <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 space-y-3">
        <p className="text-sm font-semibold text-amber-900">
          {tasks.length === 0
            ? "Stripe needs more information from the municipality"
            : `Stripe still needs ${tasks.length === 1 ? "one thing" : `${tasks.length} things`} from the municipality`}
        </p>
        {tasks.length > 0 && (
          <ul className="space-y-2">
            {tasks.map((t) => (
              <li key={t.key} className="text-sm text-amber-900">
                <span className="font-medium">{t.label}</span>
                {t.hint && <span className="block text-xs text-amber-800">{t.hint}</span>}
              </li>
            ))}
          </ul>
        )}
        {reasons.length > 0 && (
          <div className="text-xs text-amber-900">
            <p className="font-medium">Stripe says:</p>
            <ul className="list-disc pl-4">
              {reasons.map((r, i) => <li key={i}>{r}</li>)}
            </ul>
          </div>
        )}
        {onboardingButton(onlyQuestions ? "Answer Stripe's question" : "Give Stripe the missing details")}
        <p className="text-xs text-amber-800">
          This opens Stripe's secure form on this page. If the form will not move on, one of these items is the reason.
        </p>
      </div>
    );

    // Early notice, not a task: a secondary button, not the page's main action.
    const future = st.readiness === "ready" && st.futureRequirementsDue > 0 && (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 p-3">
        <p className="text-sm text-slate-600">Stripe will need additional information in the future. Review it before it becomes due.</p>
        <Button type="button" size="sm" variant="secondary" onClick={() => void connect()} disabled={connecting}>
          {connecting ? "Starting…" : "Review future Stripe requirements"}
        </Button>
      </div>
    );

    return (
      <div className="space-y-4">
        <div className="flex items-start gap-3">
          {summary.pill && (
            <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold ${summary.pill.cls}`}>{summary.pill.label}</span>
          )}
          <p className="text-sm text-slate-700">{summary.text}</p>
        </div>

        {st.readiness !== "closed" && (
          <ul className="divide-y rounded-lg border border-slate-200 px-3" aria-label="Payment setup">
            {cardRow}
            {bankRow}
            {payoutRow}
          </ul>
        )}

        {taskBox}
        {future}

        {/* An operator note: only the platform can act on it. */}
        {isTownAdmin(me) && me?.isPlatformAdmin && st.readiness !== "closed" && (
          <p className="text-xs text-slate-500">
            Platform note: bank payments also need "US bank account" turned on in the platform's Stripe Dashboard.
          </p>
        )}

        {/* Offered in every connected state. A municipality that cannot finish onboarding
            is exactly the one that needs to start again. */}
        <p className="text-xs text-slate-500">
          Connected with the wrong email address?{" "}
          <button type="button" className="underline" onClick={() => void disconnect()}>
            Disconnect and start over
          </button>
        </p>
      </div>
    );
  };

  return (
    <PageShell
      title="Finances"
      subtitle="Online payments, the GL-code registry your revenue reports group by, and the processing fees for card and bank."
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
              You can delete a code that nothing uses. Deactivate a code that is in use.
            </p>
            <Tabs
              label="GL code view"
              brand={brand}
              value={glView}
              onChange={(k) => {
                setGlView(k);
                if (k === "archived") void loadArchivedCodes();
              }}
              tabs={[
                { key: "active", label: "Active" },
                { key: "archived", label: "Archived" },
              ]}
            />
            {glView === "archived" ? (
              archivedCodes === null ? (
                <p className="text-sm text-slate-400">Loading…</p>
              ) : archivedCodes.length === 0 ? (
                <p className="text-sm text-slate-400">No archived GL codes.</p>
              ) : (
                <ul className="divide-y" aria-label="Archived GL codes">
                  {archivedCodes.map((c) => (
                    <li key={c.id} className="py-2 flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <span className="font-mono text-sm text-slate-800">{c.code}</span>
                        {c.description && <span className="ml-2 text-sm text-slate-600">{c.description}</span>}
                        <div className="text-xs text-slate-400">Removed {formatMoment(c.removedAt)}</div>
                      </div>
                      <Button type="button" variant="secondary" size="sm" onClick={() => void restoreCode(c)}>
                        Restore
                      </Button>
                    </li>
                  ))}
                </ul>
              )
            ) : (
              <>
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
                        <div className="w-44 shrink-0 text-right text-xs">
                          {glCodeUsageText(c) ? (
                            <span className="text-slate-400" title="A code in use cannot be deleted. Deactivate it instead.">
                              {glCodeUsageText(c)}
                            </span>
                          ) : confirmDelete === c.id ? (
                            <span className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                className="font-medium text-red-700 hover:underline"
                                onClick={() => void deleteCode(c)}
                              >
                                Delete {c.code}
                              </button>
                              <button type="button" className="text-slate-500 hover:underline" onClick={() => setConfirmDelete(null)}>
                                Cancel
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              className="text-slate-500 hover:text-red-700 hover:underline"
                              aria-label={`Delete ${c.code}`}
                              onClick={() => setConfirmDelete(c.id)}
                            >
                              Delete
                            </button>
                          )}
                        </div>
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
              </>
            )}
          </section>

          <section className="rounded-xl border bg-white p-5 space-y-4">
            <h2 className="font-semibold text-slate-800">Convenience fee</h2>
            <p className="text-sm text-slate-500">
              Online payments cost the town a processing fee, for card and for bank transfer. The town can
              cover it, or pass it through to the payer as a line item at online checkout (paying by check or
              cash never carries the fee).
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void feeAutosave.flush();
              }}
              className="space-y-4"
            >
              <label className="flex items-start gap-2 text-sm text-slate-700">
                <input
                  type="radio"
                  name="feeMode"
                  className="mt-0.5"
                  checked={feeMode === "absorb"}
                  onChange={() => {
                    feeDraftRef.current = { ...feeDraftRef.current, feeMode: "absorb" };
                    setFeeMode("absorb");
                    const needsGl = feeDraftRef.current.contributionCap.trim() !== "";
                    if (!needsGl) clearField("feeGlCode");
                    else if (!feeDraftRef.current.feeGlCodeId) {
                      setFieldError("feeGlCode", "Choose a GL code for the fee the payer covers.");
                      return;
                    }
                    void feeAutosave.saveNow();
                  }}
                />
                <span>
                  <span className="font-medium">The municipality covers it</span> — customers pay face value, up to any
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
                      className={`w-full rounded-md border ${fieldBorder(fe.errors.contributionCap)} px-3 py-2 text-sm`}
                      inputMode="decimal"
                      placeholder="Leave blank to cover them all"
                      value={contributionCap}
                      onChange={(e) => updateFeeNumberField("contributionCap", e.target.value, setContributionCap, true)}
                      onBlur={() => void feeAutosave.flush()}
                    />
                    <FieldError msg={fe.errors.contributionCap} />
                  </label>
                  <p className="text-xs text-slate-500">
                    Leave blank to cover them all. Above the cap, the payer covers the rest. Each payer sees their
                    share for card and bank before choosing.
                  </p>
                </div>
              )}
              <label className="flex items-start gap-2 text-sm text-slate-700">
                <input
                  type="radio"
                  name="feeMode"
                  className="mt-0.5"
                  checked={feeMode === "pass_through"}
                  onChange={() => {
                    feeDraftRef.current = { ...feeDraftRef.current, feeMode: "pass_through" };
                    setFeeMode("pass_through");
                    if (!feeDraftRef.current.feeGlCodeId) {
                      setFieldError("feeGlCode", "Choose a GL code for the fee the payer covers.");
                      return;
                    }
                    clearField("feeGlCode");
                    void feeAutosave.saveNow();
                  }}
                />
                <span>
                  <span className="font-medium">Pass it through to the payer</span> — an extra checkout line item.
                </span>
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <label className="block">
                  <span className="block text-sm text-slate-600 mb-1">Card fee percent (%)</span>
                  <input
                    aria-label="Card fee percent"
                    className={`w-full rounded-md border ${fieldBorder(fe.errors.feePercent)} px-3 py-2 text-sm`}
                    inputMode="decimal"
                    value={feePercent}
                    onChange={(e) => updateFeeNumberField("feePercent", e.target.value, setFeePercent)}
                    onBlur={() => void feeAutosave.flush()}
                  />
                  <FieldError msg={fe.errors.feePercent} />
                </label>
                <label className="block">
                  <span className="block text-sm text-slate-600 mb-1">Card fee fixed part ($)</span>
                  <input
                    aria-label="Card fee fixed part"
                    className={`w-full rounded-md border ${fieldBorder(fe.errors.feeFixed)} px-3 py-2 text-sm`}
                    inputMode="decimal"
                    value={feeFixed}
                    onChange={(e) => updateFeeNumberField("feeFixed", e.target.value, setFeeFixed)}
                    onBlur={() => void feeAutosave.flush()}
                  />
                  <FieldError msg={fe.errors.feeFixed} />
                </label>
                <div />
                <label className="block">
                  <span className="block text-sm text-slate-600 mb-1">Bank fee percent (%)</span>
                  <input
                    aria-label="Bank fee percent"
                    className={`w-full rounded-md border ${fieldBorder(fe.errors.achPercent)} px-3 py-2 text-sm`}
                    inputMode="decimal"
                    value={achPercent}
                    onChange={(e) => updateFeeNumberField("achPercent", e.target.value, setAchPercent)}
                    onBlur={() => void feeAutosave.flush()}
                  />
                  <FieldError msg={fe.errors.achPercent} />
                </label>
                <label className="block">
                  <span className="block text-sm text-slate-600 mb-1">Bank fee fixed part ($)</span>
                  <input
                    aria-label="Bank fee fixed part"
                    className={`w-full rounded-md border ${fieldBorder(fe.errors.achFixed)} px-3 py-2 text-sm`}
                    inputMode="decimal"
                    value={achFixed}
                    onChange={(e) => updateFeeNumberField("achFixed", e.target.value, setAchFixed)}
                    onBlur={() => void feeAutosave.flush()}
                  />
                  <FieldError msg={fe.errors.achFixed} />
                </label>
                <label className="block">
                  <span className="block text-sm text-slate-600 mb-1">Bank fee cap ($)</span>
                  <input
                    aria-label="Bank fee cap"
                    className={`w-full rounded-md border ${fieldBorder(fe.errors.achCap)} px-3 py-2 text-sm`}
                    inputMode="decimal"
                    value={achCap}
                    onChange={(e) => updateFeeNumberField("achCap", e.target.value, setAchCap)}
                    onBlur={() => void feeAutosave.flush()}
                  />
                  <FieldError msg={fe.errors.achCap} />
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
                      feeDraftRef.current = { ...feeDraftRef.current, feeGlCodeId: id };
                      setFeeGlCodeId(id);
                      if (!id) {
                        setFieldError("feeGlCode", "Choose a GL code for the fee the payer covers.");
                        return;
                      }
                      clearField("feeGlCode");
                      void feeAutosave.saveNow();
                    }}
                    onCreate={createGLCode}
                    error={fe.errors.feeGlCode}
                  />
                  <FieldError msg={fe.errors.feeGlCode} />
                </div>
              )}
              <SaveStatus status={feeAutosave.status} error={feeAutosave.error} onRetry={() => void feeAutosave.retry()} />
            </form>
          </section>
        </div>
      )}
      {restoreConflict && (
        <RestoreConflictDialog
          itemType="GL code"
          fieldLabel="Code"
          conflict={restoreConflict}
          onRestore={restoreCodeWithRename}
          onClose={() => setRestoreConflict(null)}
        />
      )}
    </PageShell>
  );
}

// ConnectForm collects the municipality's Stripe contact email before the account is
// created. It starts EMPTY on purpose and is never defaulted from the signed-in admin:
// this address becomes the town's Stripe sign-in identity, is frozen onto the account,
// and cannot be changed from PierKeeper afterward — so whoever sets payments up makes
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
        Connect the municipality's bank account so customers can pay online. Stripe collects the bank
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
        from PierKeeper later</strong>. Use a shared municipal address (for example
        finance@yourtown.gov) rather than one person's — whoever owns it controls the town's
        payment account.
      </p>
      <Button type="submit" disabled={connecting}>
        {connecting ? "Starting…" : "Connect bank account"}
      </Button>
    </form>
  );
}

/** What uses a GL code, in words ("Used by 2 permit types · 5 charges"), or "" when nothing does. */
export function glCodeUsageText(c: Pick<GLCode, "permitTypeCount" | "usedByFee" | "chargeCount">): string {
  const uses: string[] = [];
  if (c.permitTypeCount > 0) uses.push(c.permitTypeCount === 1 ? "1 permit type" : `${c.permitTypeCount} permit types`);
  if (c.usedByFee) uses.push("the fee");
  if (c.chargeCount > 0) uses.push(c.chargeCount === 1 ? "1 charge" : `${c.chargeCount} charges`);
  return uses.length ? `Used by ${uses.join(" · ")}` : "";
}
