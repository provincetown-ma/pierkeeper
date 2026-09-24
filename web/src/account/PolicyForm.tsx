import { useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { useFormErrors, fieldBorder, FieldError } from "../lib/formErrors";
import { Button } from "../ui/Button";
import { FormShell } from "../ui/FormShell";

type InsurancePolicy = components["schemas"]["InsurancePolicy"];
type InsurancePolicyInput = components["schemas"]["InsurancePolicyInput"];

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
  const [busy, setBusy] = useState(false);

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (busy) return;
    fe.clearAll();

    const errs: Record<string, string> = {};
    if (insuredName.trim() === "") errs.insuredName = "Insured name is required.";
    if (effectiveDate && expiryDate && effectiveDate > expiryDate)
      errs.expiryDate = "Expiry date must be on or after the effective date.";

    if (Object.keys(errs).length > 0) {
      for (const [k, v] of Object.entries(errs)) fe.setFieldError(k, v);
      flash.error("Please fix the highlighted fields.");
      const firstKey = ["insuredName", "expiryDate"].find((k) => k in errs);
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
      },
    );
    setBusy(false);
  }

  return (
    <FormShell embedded={embedded} onSubmit={submit} className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
      <label className="block">
        <span className="mb-1 block text-xs text-slate-500">
          Insured name<span className="text-red-500"> *</span>
        </span>
        <input
          id="policy-insuredName"
          className={`w-full rounded-lg border px-3 py-2 ${fieldBorder(fe.errors.insuredName)}`}
          placeholder="e.g. Jane Mariner"
          value={insuredName}
          onChange={(e) => {
            fe.clearField("insuredName");
            setInsuredName(e.target.value);
          }}
        />
        <FieldError msg={fe.errors.insuredName} />
      </label>
      <label className="block">
        <span className="mb-1 block text-xs text-slate-500">Provider</span>
        <input
          id="policy-provider"
          className="w-full rounded-lg border border-slate-300 px-3 py-2"
          placeholder="Provider"
          value={provider}
          onChange={(e) => setProvider(e.target.value)}
        />
      </label>
      <label className="block">
        <span className="mb-1 block text-xs text-slate-500">Policy number</span>
        <input
          id="policy-policyNumber"
          className="w-full rounded-lg border border-slate-300 px-3 py-2"
          placeholder="Policy number"
          value={policyNumber}
          onChange={(e) => setPolicyNumber(e.target.value)}
        />
      </label>
      <div className="flex gap-2">
        <label className="flex-1 text-xs text-slate-500">
          Effective
          <input
            id="policy-effectiveDate"
            type="date"
            className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1"
            value={effectiveDate ?? ""}
            onChange={(e) => {
              fe.clearField("expiryDate");
              setEffectiveDate(e.target.value);
            }}
          />
        </label>
        <label className="flex-1 text-xs text-slate-500">
          Expiry
          <input
            id="policy-expiryDate"
            type="date"
            className={`mt-1 w-full rounded-lg border px-2 py-1 ${fieldBorder(fe.errors.expiryDate)}`}
            value={expiryDate ?? ""}
            onChange={(e) => {
              fe.clearField("expiryDate");
              setExpiryDate(e.target.value);
            }}
          />
        </label>
      </div>
      <FieldError msg={fe.errors.expiryDate} />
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
