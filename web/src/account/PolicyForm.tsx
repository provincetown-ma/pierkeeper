import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { apiPath } from "../lib/appBase";
import { useAuth } from "../auth/AuthProvider";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverField, serverMessage } from "../lib/apiCall";
import { centsToDollars, dollarsToCents } from "../lib/format";
import { useFormErrors, fieldBorder, FieldError } from "../lib/formErrors";
import { useAutosave } from "../lib/useAutosave";
import { Button } from "../ui/Button";
import { FormShell } from "../ui/FormShell";
import { SaveStatus } from "../ui/SaveStatus";
import { CertificatePicker } from "./CertificatePicker";
import type { InsuranceExtraction } from "./certificate";

type InsurancePolicy = components["schemas"]["InsurancePolicy"];
type InsurancePolicyInput = components["schemas"]["InsurancePolicyInput"];

type PolicyDraft = {
  insuredName: string;
  provider: string;
  policyNumber: string;
  effectiveDate: string;
  expiryDate: string;
  liabilityDollars: string;
  vesselName: string;
  hullId: string;
  agentName: string;
  agentPhone: string;
  agentEmail: string;
  documentId: string | null;
};

function initialPolicyDraft(editing: InsurancePolicy | null): PolicyDraft {
  return {
    insuredName: editing?.insuredName ?? "",
    provider: editing?.provider ?? "",
    policyNumber: editing?.policyNumber ?? "",
    effectiveDate: editing?.effectiveDate ?? "",
    expiryDate: editing?.expiryDate ?? "",
    liabilityDollars: editing?.liabilityLimitCents != null ? centsToDollars(editing.liabilityLimitCents) : "",
    vesselName: editing?.vesselName ?? "",
    hullId: editing?.hullId ?? "",
    agentName: editing?.agentName ?? "",
    agentPhone: editing?.agentPhone ?? "",
    agentEmail: editing?.agentEmail ?? "",
    documentId: editing?.documentId ?? null,
  };
}

function validatePolicyDraft(d: PolicyDraft): Record<string, string> {
  const errs: Record<string, string> = {};
  if (d.insuredName.trim() === "") errs.insuredName = "Insured name is required.";
  if (d.effectiveDate && d.expiryDate && d.effectiveDate > d.expiryDate) {
    errs.expiryDate = "Expiry date must be on or after the effective date.";
  }
  if (d.liabilityDollars.trim() !== "" && (!Number.isFinite(Number(d.liabilityDollars)) || Number(d.liabilityDollars) < 0)) {
    errs.liabilityLimit = "Enter the liability limit in dollars.";
  }
  return errs;
}

function buildPolicyBody(d: PolicyDraft): InsurancePolicyInput {
  return {
    insuredName: d.insuredName.trim(),
    provider: d.provider.trim(),
    policyNumber: d.policyNumber.trim(),
    effectiveDate: d.effectiveDate || null,
    expiryDate: d.expiryDate || null,
    documentId: d.documentId,
    liabilityLimitCents: d.liabilityDollars.trim() === "" ? null : dollarsToCents(d.liabilityDollars),
    vesselName: d.vesselName.trim(),
    hullId: d.hullId.trim(),
    agentName: d.agentName.trim(),
    agentPhone: d.agentPhone.trim(),
    agentEmail: d.agentEmail.trim(),
  };
}

function FromCertificateTag({ show }: { show: boolean }) {
  return show ? (
    <span className="ml-2 rounded-sm bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-sky-700">From your certificate</span>
  ) : null;
}

/**
 * Reusable insurance-policy sub-form, used by both the dedicated /account/insurance page
 * (add + edit) and MyVessels' inline "add a policy" affordance (create-only). It owns the
 * full set of policy inputs (insured name + provider + policy number + effective/expiry
 * dates), the create (POST) / edit (PUT) call, and field-level validation:
 *   - insuredName is required;
 *   - when BOTH dates are set, effective must be ≤ expiry.
 * `editing` (null = create) seeds the inputs and switches POST→autosave PUT. `onSaved(policy)`
 * fires with the saved policy on success; `onDone` / `onCancel` closes the form when dismissed.
 */
export function PolicyForm({
  editing = null,
  brand,
  submitLabel,
  onSaved,
  onDone,
  onCancel,
  embedded,
}: {
  editing?: InsurancePolicy | null;
  brand: string;
  /** Defaults to "Add policy" when creating. */
  submitLabel?: string;
  onSaved: (p: InsurancePolicy) => void;
  onDone?: () => void;
  onCancel?: () => void;
  // True when rendered inside another <form> (the vessel form): nested forms are invalid
  // HTML and the inner submit never fires.
  embedded?: boolean;
}) {
  const flash = useFlash();
  const fe = useFormErrors();
  const isEdit = editing != null;
  const close = onDone ?? onCancel;

  const seed = initialPolicyDraft(editing);
  const [insuredName, setInsuredName] = useState(seed.insuredName);
  const [provider, setProvider] = useState(seed.provider);
  const [policyNumber, setPolicyNumber] = useState(seed.policyNumber);
  const [effectiveDate, setEffectiveDate] = useState(seed.effectiveDate);
  const [expiryDate, setExpiryDate] = useState(seed.expiryDate);
  const [liabilityDollars, setLiabilityDollars] = useState(seed.liabilityDollars);
  const [vesselName, setVesselName] = useState(seed.vesselName);
  const [hullId, setHullId] = useState(seed.hullId);
  const [agentName, setAgentName] = useState(seed.agentName);
  const [agentPhone, setAgentPhone] = useState(seed.agentPhone);
  const [agentEmail, setAgentEmail] = useState(seed.agentEmail);
  // The certificate on the policy: the stored one, or the primary one read.
  const [documentId, setDocumentId] = useState<string | null>(seed.documentId);
  const draftRef = useRef<PolicyDraft>(seed);
  // Which inputs the certificate filled. An edit drops the tag.
  const [fromCert, setFromCert] = useState<Set<string>>(new Set());
  const [notes, setNotes] = useState<string[]>([]);
  const { me } = useAuth();
  const canRead = !!me?.features?.insuranceExtraction;
  const [busy, setBusy] = useState(false);
  const [certsBusy, setCertsBusy] = useState(false);
  const certsBusyRef = useRef(false);
  // The server's refusal of the certificate on save. The certificate has no input to mark.
  const [certError, setCertError] = useState("");

  const validateEdit = useCallback((): boolean => {
    const errs = validatePolicyDraft(draftRef.current);
    if (Object.keys(errs).length > 0) {
      for (const [k, v] of Object.entries(errs)) fe.setFieldError(k, v);
      return false;
    }
    return true;
  }, [fe]);

  const saveEdit = useCallback(async () => {
    if (!editing) return { ok: true };
    fe.clearAll();
    setCertError("");
    const body = buildPolicyBody(draftRef.current);
    const res = await api.PUT("/insurance-policies/{id}", { params: { path: { id: editing.id } }, body });
    if (!res.response.ok) {
      const msg = serverMessage(res.error);
      const raw = serverField(res.error);
      if (res.response.status === 400 && msg && raw) {
        if (raw === "documentId") {
          setCertError(msg);
        } else {
          // The server names the liability input liabilityLimitCents; the form calls it liabilityLimit.
          const field = raw === "liabilityLimitCents" ? "liabilityLimit" : raw;
          fe.setFieldError(field, msg);
        }
      }
      return { ok: false, error: msg ?? "Could not save policy." };
    }
    if (res.data) onSaved(res.data);
    return { ok: true };
  }, [editing, fe, onSaved]);

  const autosave = useAutosave({
    save: saveEdit,
    validate: validateEdit,
    enabled: isEdit,
  });

  const editingId = editing?.id ?? null;
  const prevEditingIdRef = useRef(editingId);
  useEffect(() => {
    if (prevEditingIdRef.current === editingId) return;
    prevEditingIdRef.current = editingId;
    const next = initialPolicyDraft(editing);
    draftRef.current = next;
    setInsuredName(next.insuredName);
    setProvider(next.provider);
    setPolicyNumber(next.policyNumber);
    setEffectiveDate(next.effectiveDate);
    setExpiryDate(next.expiryDate);
    setLiabilityDollars(next.liabilityDollars);
    setVesselName(next.vesselName);
    setHullId(next.hullId);
    setAgentName(next.agentName);
    setAgentPhone(next.agentPhone);
    setAgentEmail(next.agentEmail);
    setDocumentId(next.documentId);
    setFromCert(new Set());
    setNotes([]);
    certsBusyRef.current = false;
    setCertsBusy(false);
    setCertError("");
    fe.clearAll();
    autosave.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingId]);

  function updateField<K extends keyof PolicyDraft>(
    key: K,
    val: PolicyDraft[K],
    setter: (v: PolicyDraft[K]) => void,
    errorKey: string = key,
  ) {
    untag(key);
    fe.clearField(errorKey);
    draftRef.current = { ...draftRef.current, [key]: val };
    setter(val);
    if (isEdit) autosave.schedule();
  }

  // applyDraft merges every field the server found without overwriting values already present.
  function applyDraft(_file: File, d: InsuranceExtraction) {
    setCertError("");
    if (draftRef.current.documentId == null) {
      draftRef.current = { ...draftRef.current, documentId: d.documentId };
      setDocumentId(d.documentId);
    }
    if (!d.readable) {
      return;
    }
    const f = d.fields;
    const addedTags: string[] = [];
    const nextDraft = { ...draftRef.current };
    const set = <K extends keyof PolicyDraft>(
      tagKey: string,
      draftKey: K,
      v: PolicyDraft[K] | null | undefined,
      setter: (s: PolicyDraft[K]) => void,
    ) => {
      if (v == null) return;
      const existing = nextDraft[draftKey];
      if (existing != null && String(existing).trim() !== "") return;
      nextDraft[draftKey] = v;
      setter(v);
      addedTags.push(tagKey);
    };
    set("insuredName", "insuredName", f.insuredName, setInsuredName);
    set("provider", "provider", f.provider, setProvider);
    set("policyNumber", "policyNumber", f.policyNumber, setPolicyNumber);
    set("effectiveDate", "effectiveDate", f.effectiveDate, setEffectiveDate);
    set("expiryDate", "expiryDate", f.expiryDate, setExpiryDate);
    set(
      "liabilityLimit",
      "liabilityDollars",
      f.liabilityLimitCents != null ? centsToDollars(f.liabilityLimitCents) : null,
      setLiabilityDollars,
    );
    set("vesselName", "vesselName", f.vesselName, setVesselName);
    set("hullId", "hullId", f.hullId, setHullId);
    set("agentName", "agentName", f.agentName, setAgentName);
    set("agentPhone", "agentPhone", f.agentPhone, setAgentPhone);
    set("agentEmail", "agentEmail", f.agentEmail, setAgentEmail);
    draftRef.current = nextDraft;
    if (addedTags.length > 0) {
      setFromCert((prev) => {
        const next = new Set(prev);
        for (const k of addedTags) next.add(k);
        return next;
      });
    }
    fe.clearAll();
  }

  function handleCertificatesChange(state: { documentId: string | null; notes: string[]; busy: boolean }) {
    const prevDoc = draftRef.current.documentId;
    certsBusyRef.current = state.busy;
    setCertsBusy(state.busy);
    setCertError("");
    draftRef.current = { ...draftRef.current, documentId: state.documentId };
    setDocumentId(state.documentId);
    setNotes(state.notes);
    if (state.documentId === null && !state.busy) {
      setFromCert(new Set());
      if (isEdit && prevDoc !== null) void autosave.saveNow();
    }
  }
  const untag = (key: string) =>
    setFromCert((s) => {
      if (!s.has(key)) return s;
      const n = new Set(s);
      n.delete(key);
      return n;
    });
  const tag = (k: string) => <FromCertificateTag show={fromCert.has(k)} />;

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (isEdit) {
      void autosave.flush();
      return;
    }
    if (busy || certsBusyRef.current) return;
    fe.clearAll();

    const errs = validatePolicyDraft(draftRef.current);
    if (Object.keys(errs).length > 0) {
      for (const [k, v] of Object.entries(errs)) fe.setFieldError(k, v);
      flash.error("Please fix the highlighted fields.");
      const firstKey = ["insuredName", "expiryDate", "liabilityLimit"].find((k) => k in errs);
      document.getElementById(`policy-${firstKey}`)?.focus();
      return;
    }

    setBusy(true);
    const body = buildPolicyBody(draftRef.current);
    await apiCall(
      () => api.POST("/insurance-policies", { body }),
      {
        flash,
        success: "Policy added.",
        onSuccess: (data) => {
          if (data) onSaved(data);
        },
        onError: (status, data) => {
          const msg = serverMessage(data);
          const raw = serverField(data);
          if (status !== 400 || !msg || !raw) return false;
          flash.error("Please fix the highlighted fields.");
          if (raw === "documentId") {
            setCertError(msg);
            return true;
          }
          // The server names the liability input liabilityLimitCents; the form calls it liabilityLimit.
          const field = raw === "liabilityLimitCents" ? "liabilityLimit" : raw;
          fe.setFieldError(field, msg);
          const el = document.getElementById(`policy-${field}`);
          el?.scrollIntoView?.({ block: "center" });
          el?.focus();
          return true;
        },
      },
    );
    setBusy(false);
  }

  async function handleDone() {
    if (certsBusyRef.current) return;
    const ok = await autosave.flush();
    if (ok) close?.();
  }

  return (
    <FormShell embedded={embedded} onSubmit={submit} className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
      {canRead && (
        <CertificatePicker
          key={editingId ?? "new"}
          initialAttached={editing?.documentId ? { id: editing.documentId, name: "View certificate", url: apiPath(`/documents/${editing.documentId}`) } : null}
          onExtracted={applyDraft}
          onCertificatesChange={handleCertificatesChange}
          onBatchComplete={() => {
            if (isEdit && draftRef.current.documentId !== null) void autosave.saveNow();
          }}
        />
      )}
      {certError && (
        <p role="alert" className="text-sm text-red-600">
          {certError}
        </p>
      )}
      {notes.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-5 text-sm text-amber-800" aria-label="Notes from your certificate">
          {notes.map((n, i) => (
            <li key={`${i}-${n}`}>{n}</li>
          ))}
        </ul>
      )}
      <label className="block">
        <span className="mb-1 block text-xs text-slate-500">
          Insured name<span className="text-red-500"> *</span>
          {tag("insuredName")}
        </span>
        <input
          id="policy-insuredName"
          className={`w-full rounded-lg border px-3 py-2 ${fieldBorder(fe.errors.insuredName)}`}
          placeholder="e.g. Jane Mariner"
          value={insuredName}
          onChange={(e) => updateField("insuredName", e.target.value, setInsuredName)}
          onBlur={isEdit ? () => void autosave.flush() : undefined}
        />
        <FieldError msg={fe.errors.insuredName} />
      </label>
      <label className="block">
        <span className="mb-1 block text-xs text-slate-500">Provider{tag("provider")}</span>
        <input
          id="policy-provider"
          className={`w-full rounded-lg border px-3 py-2 ${fieldBorder(fe.errors.provider)}`}
          placeholder="Provider"
          value={provider}
          onChange={(e) => updateField("provider", e.target.value, setProvider)}
          onBlur={isEdit ? () => void autosave.flush() : undefined}
        />
        <FieldError msg={fe.errors.provider} />
      </label>
      <label className="block">
        <span className="mb-1 block text-xs text-slate-500">Policy number{tag("policyNumber")}</span>
        <input
          id="policy-policyNumber"
          className={`w-full rounded-lg border px-3 py-2 ${fieldBorder(fe.errors.policyNumber)}`}
          placeholder="Policy number"
          value={policyNumber}
          onChange={(e) => updateField("policyNumber", e.target.value, setPolicyNumber)}
          onBlur={isEdit ? () => void autosave.flush() : undefined}
        />
        <FieldError msg={fe.errors.policyNumber} />
      </label>
      <div className="flex gap-2">
        <label className="flex-1 text-xs text-slate-500">
          <span>Effective{tag("effectiveDate")}</span>
          <input
            id="policy-effectiveDate"
            type="date"
            className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1"
            value={effectiveDate ?? ""}
            onChange={(e) => updateField("effectiveDate", e.target.value, setEffectiveDate, "expiryDate")}
            onBlur={isEdit ? () => void autosave.flush() : undefined}
          />
        </label>
        <label className="flex-1 text-xs text-slate-500">
          <span>Expiry{tag("expiryDate")}</span>
          <input
            id="policy-expiryDate"
            type="date"
            className={`mt-1 w-full rounded-lg border px-2 py-1 ${fieldBorder(fe.errors.expiryDate)}`}
            value={expiryDate ?? ""}
            onChange={(e) => updateField("expiryDate", e.target.value, setExpiryDate, "expiryDate")}
            onBlur={isEdit ? () => void autosave.flush() : undefined}
          />
        </label>
      </div>
      <FieldError msg={fe.errors.expiryDate} />
      <label className="block">
        <span className="mb-1 block text-xs text-slate-500">
          Liability limit (USD, each occurrence){tag("liabilityLimit")}
        </span>
        <input
          id="policy-liabilityLimit"
          type="number"
          step="0.01"
          className={`w-full rounded-lg border px-3 py-2 ${fieldBorder(fe.errors.liabilityLimit)}`}
          placeholder="e.g. 500000"
          value={liabilityDollars}
          onChange={(e) => {
            untag("liabilityLimit");
            fe.clearField("liabilityLimit");
            const val = e.target.value;
            draftRef.current = { ...draftRef.current, liabilityDollars: val };
            setLiabilityDollars(val);
            if (isEdit) autosave.schedule();
          }}
          onBlur={isEdit ? () => void autosave.flush() : undefined}
        />
        <FieldError msg={fe.errors.liabilityLimit} />
      </label>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-xs text-slate-500">Vessel name{tag("vesselName")}</span>
          <input
            id="policy-vesselName"
            className={`w-full rounded-lg border px-3 py-2 ${fieldBorder(fe.errors.vesselName)}`}
            value={vesselName}
            onChange={(e) => updateField("vesselName", e.target.value, setVesselName)}
            onBlur={isEdit ? () => void autosave.flush() : undefined}
          />
          <FieldError msg={fe.errors.vesselName} />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs text-slate-500">Hull ID (HIN){tag("hullId")}</span>
          <input
            id="policy-hullId"
            className={`w-full rounded-lg border px-3 py-2 ${fieldBorder(fe.errors.hullId)}`}
            value={hullId}
            onChange={(e) => updateField("hullId", e.target.value, setHullId)}
            onBlur={isEdit ? () => void autosave.flush() : undefined}
          />
          <FieldError msg={fe.errors.hullId} />
        </label>
      </div>
      <fieldset className="rounded-lg border border-slate-200 p-2">
        <legend className="px-1 text-xs text-slate-500">Agent or broker</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          <label className="block">
            <span className="mb-1 block text-xs text-slate-500">Name{tag("agentName")}</span>
            <input
              id="policy-agentName"
              className={`w-full rounded-lg border px-3 py-2 ${fieldBorder(fe.errors.agentName)}`}
              value={agentName}
              onChange={(e) => updateField("agentName", e.target.value, setAgentName)}
              onBlur={isEdit ? () => void autosave.flush() : undefined}
            />
            <FieldError msg={fe.errors.agentName} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-slate-500">Phone{tag("agentPhone")}</span>
            <input
              id="policy-agentPhone"
              type="tel"
              className={`w-full rounded-lg border px-3 py-2 ${fieldBorder(fe.errors.agentPhone)}`}
              value={agentPhone}
              onChange={(e) => updateField("agentPhone", e.target.value, setAgentPhone)}
              onBlur={isEdit ? () => void autosave.flush() : undefined}
            />
            <FieldError msg={fe.errors.agentPhone} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs text-slate-500">Email{tag("agentEmail")}</span>
            <input
              id="policy-agentEmail"
              type="email"
              className={`w-full rounded-lg border px-3 py-2 ${fieldBorder(fe.errors.agentEmail)}`}
              value={agentEmail}
              onChange={(e) => updateField("agentEmail", e.target.value, setAgentEmail)}
              onBlur={isEdit ? () => void autosave.flush() : undefined}
            />
            <FieldError msg={fe.errors.agentEmail} />
          </label>
        </div>
      </fieldset>
      {isEdit ? (
        <div className="flex flex-wrap items-center gap-3 pt-1">
          {close && (
            <Button type="button" disabled={certsBusy} onClick={() => void handleDone()} style={{ background: brand }}>
              {certsBusy ? "Reading…" : "Done"}
            </Button>
          )}
          <SaveStatus status={autosave.status} error={autosave.error} onRetry={() => void autosave.retry()} />
        </div>
      ) : (
        <div className="flex gap-2 pt-1">
          <Button
            type={embedded ? "button" : "submit"}
            onClick={embedded ? () => void submit() : undefined}
            disabled={busy || certsBusy}
            style={{ background: brand }}
          >
            {certsBusy ? "Reading…" : busy ? "Saving…" : (submitLabel ?? "Add policy")}
          </Button>
          {onCancel && (
            <Button type="button" variant="secondary" onClick={onCancel}>
              Cancel
            </Button>
          )}
        </div>
      )}
    </FormShell>
  );
}
