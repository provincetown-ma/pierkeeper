import { useState, type FormEvent } from "react";
import { apiPath } from "../lib/appBase";
import type { components } from "@harbor/core";
import { useAuth } from "../auth/AuthProvider";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverField, serverMessage } from "../lib/apiCall";
import { centsToDollars, dollarsToCents } from "../lib/format";
import { useFormErrors, fieldBorder, FieldError } from "../lib/formErrors";
import { Button } from "../ui/Button";
import { FormShell } from "../ui/FormShell";
import { CertificatePicker } from "./CertificatePicker";
import type { InsuranceExtraction } from "./certificate";

type InsurancePolicy = components["schemas"]["InsurancePolicy"];
type InsurancePolicyInput = components["schemas"]["InsurancePolicyInput"];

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
 * `editing` (null = create) seeds the inputs and switches POST→PUT. `onSaved(policy)` fires
 * with the saved policy on success; `onCancel` (optional) renders a Cancel button.
 */
export function PolicyForm({
  editing = null,
  brand,
  submitLabel,
  onSaved,
  onCancel,
  embedded,
}: {
  editing?: InsurancePolicy | null;
  brand: string;
  /** Defaults to "Save policy". */
  submitLabel?: string;
  onSaved: (p: InsurancePolicy) => void;
  onCancel?: () => void;
  // True when rendered inside another <form> (the vessel form): nested forms are invalid
  // HTML and the inner submit never fires.
  embedded?: boolean;
}) {
  const flash = useFlash();
  const fe = useFormErrors();
  const [insuredName, setInsuredName] = useState(editing?.insuredName ?? "");
  const [provider, setProvider] = useState(editing?.provider ?? "");
  const [policyNumber, setPolicyNumber] = useState(editing?.policyNumber ?? "");
  const [effectiveDate, setEffectiveDate] = useState(editing?.effectiveDate ?? "");
  const [expiryDate, setExpiryDate] = useState(editing?.expiryDate ?? "");
  const [liabilityDollars, setLiabilityDollars] = useState(
    editing?.liabilityLimitCents != null ? centsToDollars(editing.liabilityLimitCents) : "",
  );
  const [vesselName, setVesselName] = useState(editing?.vesselName ?? "");
  const [hullId, setHullId] = useState(editing?.hullId ?? "");
  const [agentName, setAgentName] = useState(editing?.agentName ?? "");
  const [agentPhone, setAgentPhone] = useState(editing?.agentPhone ?? "");
  const [agentEmail, setAgentEmail] = useState(editing?.agentEmail ?? "");
  // The certificate on the policy: the stored one, or the one just read.
  const [documentId, setDocumentId] = useState<string | null>(editing?.documentId ?? null);
  const [documentName, setDocumentName] = useState(editing?.documentId ? "View certificate" : "");
  // Which inputs the certificate filled. An edit drops the tag.
  const [fromCert, setFromCert] = useState<Set<string>>(new Set());
  const [notes, setNotes] = useState<string[]>([]);
  const { me } = useAuth();
  const canRead = !!me?.features?.insuranceExtraction;
  const [busy, setBusy] = useState(false);
  // The server's refusal of the certificate on save. The certificate has no input to mark.
  const [certError, setCertError] = useState("");

  // applyDraft fills every field the server found. The server omits a field it did not find.
  function applyDraft(file: File, d: InsuranceExtraction) {
    setCertError("");
    setDocumentId(d.documentId);
    setDocumentName(file.name);
    setNotes(d.notes);
    if (!d.readable) {
      setFromCert(new Set());
      return;
    }
    const f = d.fields;
    const filled = new Set<string>();
    const set = (key: string, v: string | null | undefined, setter: (s: string) => void) => {
      if (v == null) return;
      setter(v);
      filled.add(key);
    };
    set("insuredName", f.insuredName, setInsuredName);
    set("provider", f.provider, setProvider);
    set("policyNumber", f.policyNumber, setPolicyNumber);
    set("effectiveDate", f.effectiveDate, setEffectiveDate);
    set("expiryDate", f.expiryDate, setExpiryDate);
    set("liabilityLimit", f.liabilityLimitCents != null ? centsToDollars(f.liabilityLimitCents) : null, setLiabilityDollars);
    set("vesselName", f.vesselName, setVesselName);
    set("hullId", f.hullId, setHullId);
    set("agentName", f.agentName, setAgentName);
    set("agentPhone", f.agentPhone, setAgentPhone);
    set("agentEmail", f.agentEmail, setAgentEmail);
    setFromCert(filled);
    fe.clearAll();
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
    if (busy) return;
    fe.clearAll();

    const errs: Record<string, string> = {};
    if (insuredName.trim() === "") errs.insuredName = "Insured name is required.";
    if (effectiveDate && expiryDate && effectiveDate > expiryDate)
      errs.expiryDate = "Expiry date must be on or after the effective date.";
    if (liabilityDollars.trim() !== "" && (!Number.isFinite(Number(liabilityDollars)) || Number(liabilityDollars) < 0))
      errs.liabilityLimit = "Enter the liability limit in dollars.";

    if (Object.keys(errs).length > 0) {
      for (const [k, v] of Object.entries(errs)) fe.setFieldError(k, v);
      flash.error("Please fix the highlighted fields.");
      const firstKey = ["insuredName", "expiryDate", "liabilityLimit"].find((k) => k in errs);
      document.getElementById(`policy-${firstKey}`)?.focus();
      return;
    }

    setBusy(true);
    const body: InsurancePolicyInput = {
      insuredName: insuredName.trim(),
      provider: provider.trim(),
      policyNumber: policyNumber.trim(),
      effectiveDate: effectiveDate || null,
      expiryDate: expiryDate || null,
      documentId,
      liabilityLimitCents: liabilityDollars.trim() === "" ? null : dollarsToCents(liabilityDollars),
      vesselName: vesselName.trim(),
      hullId: hullId.trim(),
      agentName: agentName.trim(),
      agentPhone: agentPhone.trim(),
      agentEmail: agentEmail.trim(),
    };
    await apiCall(
      () =>
        editing
          ? api.PUT("/insurance-policies/{id}", { params: { path: { id: editing.id } }, body })
          : api.POST("/insurance-policies", { body }),
      {
        flash,
        success: editing ? "Policy updated." : "Policy added.",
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

  return (
    <FormShell embedded={embedded} onSubmit={submit} className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
      {canRead && (
        <CertificatePicker
          onDraft={applyDraft}
          attached={documentId ? { name: documentName || "Certificate", url: editing?.documentId === documentId ? apiPath(`/documents/${documentId}`) : undefined } : null}
          onDetach={() => {
            setCertError("");
            setDocumentId(null);
            setDocumentName("");
            setFromCert(new Set());
            setNotes([]);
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
          onChange={(e) => {
            untag("insuredName");
            fe.clearField("insuredName");
            setInsuredName(e.target.value);
          }}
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
          onChange={(e) => {
            untag("provider");
            fe.clearField("provider");
            setProvider(e.target.value);
          }}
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
          onChange={(e) => {
            untag("policyNumber");
            fe.clearField("policyNumber");
            setPolicyNumber(e.target.value);
          }}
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
            onChange={(e) => {
              untag("effectiveDate");
              fe.clearField("expiryDate");
              setEffectiveDate(e.target.value);
            }}
          />
        </label>
        <label className="flex-1 text-xs text-slate-500">
          <span>Expiry{tag("expiryDate")}</span>
          <input
            id="policy-expiryDate"
            type="date"
            className={`mt-1 w-full rounded-lg border px-2 py-1 ${fieldBorder(fe.errors.expiryDate)}`}
            value={expiryDate ?? ""}
            onChange={(e) => {
              untag("expiryDate");
              fe.clearField("expiryDate");
              setExpiryDate(e.target.value);
            }}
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
            setLiabilityDollars(e.target.value);
          }}
        />
        <FieldError msg={fe.errors.liabilityLimit} />
      </label>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-xs text-slate-500">Vessel name{tag("vesselName")}</span>
          <input id="policy-vesselName" className={`w-full rounded-lg border px-3 py-2 ${fieldBorder(fe.errors.vesselName)}`} value={vesselName}
            onChange={(e) => { untag("vesselName"); fe.clearField("vesselName"); setVesselName(e.target.value); }} />
          <FieldError msg={fe.errors.vesselName} />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs text-slate-500">Hull ID (HIN){tag("hullId")}</span>
          <input id="policy-hullId" className={`w-full rounded-lg border px-3 py-2 ${fieldBorder(fe.errors.hullId)}`} value={hullId}
            onChange={(e) => { untag("hullId"); fe.clearField("hullId"); setHullId(e.target.value); }} />
          <FieldError msg={fe.errors.hullId} />
        </label>
      </div>
      <fieldset className="rounded-lg border border-slate-200 p-2">
        <legend className="px-1 text-xs text-slate-500">Agent or broker</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          <label className="block">
          <span className="mb-1 block text-xs text-slate-500">Name{tag("agentName")}</span>
          <input id="policy-agentName" className={`w-full rounded-lg border px-3 py-2 ${fieldBorder(fe.errors.agentName)}`} value={agentName}
            onChange={(e) => { untag("agentName"); fe.clearField("agentName"); setAgentName(e.target.value); }} />
          <FieldError msg={fe.errors.agentName} />
        </label>
          <label className="block">
          <span className="mb-1 block text-xs text-slate-500">Phone{tag("agentPhone")}</span>
          <input id="policy-agentPhone" type="tel" className={`w-full rounded-lg border px-3 py-2 ${fieldBorder(fe.errors.agentPhone)}`} value={agentPhone}
            onChange={(e) => { untag("agentPhone"); fe.clearField("agentPhone"); setAgentPhone(e.target.value); }} />
          <FieldError msg={fe.errors.agentPhone} />
        </label>
          <label className="block">
          <span className="mb-1 block text-xs text-slate-500">Email{tag("agentEmail")}</span>
          <input id="policy-agentEmail" type="email" className={`w-full rounded-lg border px-3 py-2 ${fieldBorder(fe.errors.agentEmail)}`} value={agentEmail}
            onChange={(e) => { untag("agentEmail"); fe.clearField("agentEmail"); setAgentEmail(e.target.value); }} />
          <FieldError msg={fe.errors.agentEmail} />
        </label>
        </div>
      </fieldset>
      <div className="flex gap-2 pt-1">
        <Button
          type={embedded ? "button" : "submit"}
          onClick={embedded ? () => void submit() : undefined}
          disabled={busy}
          style={{ background: brand }}
        >
          {busy ? "Saving…" : (submitLabel ?? "Save policy")}
        </Button>
        {onCancel && (
          <Button type="button" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </FormShell>
  );
}
