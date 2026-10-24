import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverField, serverMessage } from "../lib/apiCall";
import { useFormErrors, fieldBorder, FieldError } from "../lib/formErrors";
import { Button } from "../ui/Button";
import { DynamicField, type FieldKind } from "../ui/DynamicField";
import type { DocumentConfig } from "../ui/DocumentField";
import { PolicyForm } from "./PolicyForm";
import { FormShell } from "../ui/FormShell";

type Vessel = components["schemas"]["Vessel"];
type VesselType = components["schemas"]["VesselType"];
type VesselTypeField = components["schemas"]["VesselTypeField"];
type InsurancePolicy = components["schemas"]["InsurancePolicy"];

// A field/insurance "show" rule is visible when always-on, or commercial-only and the
// boater has flagged the vessel as commercial. (insurance_show also allows "never".)
export const effVisible = (show: string, commercial: boolean) =>
  show === "always" || (show === "commercial" && commercial);
// A requirement is effective when unconditionally required, or required-if-commercial and flagged.
export const effRequired = (req: string, commercial: boolean, commercialOnly = false) =>
  ((req === "required_to_submit" || req === "required") && (!commercialOnly || commercial)) ||
  (req === "required_if_commercial" && commercial);

// The smart vessel form: the chosen type + the commercial flag drive which fields render
// and which are required. Extracted from MyVessels so the Apply flow can reuse it to let
// an applicant add a boat inline instead of leaving the application to go create one
// (convention #15). onSaved receives the saved vessel so a caller can select it.
export function VesselForm({
  types,
  policies,
  editing,
  brand,
  onPolicyAdded,
  reloadPolicies,
  onSaved,
  onCancel,
  embedded,
  adminCustomerUserId,
  ownerUnknown = false,
  onBusyChange,
}: {
  types: VesselType[];
  policies: InsurancePolicy[];
  editing: Vessel | null;
  brand: string;
  onPolicyAdded: (p: InsurancePolicy) => void;
  reloadPolicies: () => Promise<void>;
  onSaved: (saved?: Vessel) => void;
  // True when rendered inside another <form> (e.g. the Apply page): nested forms are
  // invalid HTML and the inner submit never fires.
  embedded?: boolean;
  adminCustomerUserId?: string;
  ownerUnknown?: boolean;
  onBusyChange?: (busy: boolean) => void;
  onCancel: () => void;
}) {
  const flash = useFlash();
  const fe = useFormErrors();

  const [vesselTypeId, setVesselTypeId] = useState(editing?.vesselTypeId ?? types[0]?.id ?? "");
  const [name, setName] = useState(editing?.name ?? "");
  const [length, setLength] = useState(editing ? String(editing.lengthFt) : "");
  const [commercial, setCommercial] = useState(editing?.commercial ?? false);
  const [insuranceId, setInsuranceId] = useState(editing?.insurancePolicyId ?? "");
  // Seed from the editing vessel, normalizing stored values to display form: the server
  // returns jsonb numbers as JS numbers, so coerce non-booleans to strings (matching the
  // create path + DynamicField's string inputs) — otherwise a saved number field would be
  // dropped on save and falsely flagged required. Booleans stay boolean (the checkbox).
  const [fieldValues, setFieldValues] = useState<Record<string, unknown>>(() => {
    const raw = (editing?.fieldValues ?? {}) as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw)) {
      out[k] = typeof v === "boolean" || v == null || typeof v === "object" ? v : String(v);
    }
    return out;
  });
  const [showPolicyForm, setShowPolicyForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uploads, setUploads] = useState<Record<string, boolean>>({});
  const uploading = Object.values(uploads).some(Boolean);
  useEffect(() => { onBusyChange?.(busy || uploading); }, [busy, uploading, onBusyChange]);

  const type = useMemo(() => types.find((t) => t.id === vesselTypeId), [types, vesselTypeId]);

  // Only the fields that are effectively visible for the current commercial flag.
  const visibleFields = useMemo<VesselTypeField[]>(
    () => (type?.fields ?? []).filter((f) => effVisible(f.show, commercial) && !(ownerUnknown && f.type === "document")),
    [type, commercial, ownerUnknown],
  );

  const insuranceVisible = !ownerUnknown && !!type && effVisible(type.insuranceShow, commercial);
  const insuranceRequired = !!type && effRequired(type.insuranceRequired, commercial);

  const setFieldValue = (key: string, v: unknown) => {
    fe.clearField(`field.${key}`);
    setFieldValues((s) => ({ ...s, [key]: v }));
  };

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (busy || uploading) return;
    fe.clearAll();

    const errs: Record<string, string> = {};
    const lenNum = Number(length);
    if (length.trim() === "" || !Number.isFinite(lenNum) || lenNum <= 0)
      errs.length = "Length (ft) is required and must be greater than 0.";

    for (const f of visibleFields) {
      if (effRequired(f.requirement, commercial, f.requiredCommercialOnly) && f.type !== "boolean") {
        const v = fieldValues[f.key];
        const filled = f.type === "document"
          ? (Array.isArray(v) ? v.length > 0 : typeof v === "string" && v !== "")
          : typeof v === "string" && v.trim() !== "";
        if (!filled) errs[`field.${f.key}`] = "This field is required.";
      }
    }
    if (insuranceVisible && insuranceRequired && insuranceId === "")
      errs.insurance = "An insurance policy is required for this vessel.";

    if (Object.keys(errs).length > 0) {
      for (const [k, v] of Object.entries(errs)) fe.setFieldError(k, v);
      flash.error("Please fix the highlighted fields.");
      const order = ["length", ...visibleFields.map((f) => `field.${f.key}`), "insurance"];
      const firstKey = order.find((k) => k in errs);
      if (firstKey) {
        const el =
          firstKey === "length"
            ? document.getElementById("vessel-length")
            : firstKey === "insurance"
              ? document.getElementById("vessel-insurance")
              : document.getElementById(`vessel-field-${firstKey.slice(6)}`);
        el?.scrollIntoView({ block: "center" });
        el?.focus();
      }
      return;
    }

    setBusy(true);

    // Build field_values keyed by field_key, coercing number fields, only for visible fields.
    const outValues: Record<string, unknown> = {};
    for (const f of visibleFields) {
      const v = fieldValues[f.key];
      if (f.type === "document") { if (v) outValues[f.key] = v; }
      else if (f.type === "boolean") outValues[f.key] = !!v;
      else if (typeof v === "string" && v !== "")
        outValues[f.key] = f.type === "number" ? Number(v) : v;
    }

    const body: components["schemas"]["VesselInput"] = {
      vesselTypeId,
      name: name.trim(),
      lengthFt: lenNum,
      commercial,
      insurancePolicyId: insuranceVisible && insuranceId !== "" ? insuranceId : null,
      fieldValues: outValues,
    };

    try {
      await apiCall(
        () =>
          adminCustomerUserId || ownerUnknown
            ? api.POST("/admin/vessels", { body: { ...body, ...(ownerUnknown ? { ownerUnknown: true } : { customerUserId: adminCustomerUserId }) } })
            : editing
            ? api.PUT("/vessels/{id}", { params: { path: { id: editing.id } }, body })
            : api.POST("/vessels", { body }),
        {
          flash,
          success: editing ? "Vessel updated." : "Vessel added.",
          onError: (_status, error) => {
            const field = serverField(error);
            const message = serverMessage(error);
            if (field && message) {
              fe.setFieldError(field, message);
              const id = field.startsWith("field.") ? `vessel-field-${field.slice(6)}`
                : field === "vesselTypeId" ? "vessel-type" : `vessel-${field}`;
              document.getElementById(id)?.focus();
            }
            return false;
          },
          onSuccess: (saved) => onSaved(saved),
        },
      );
    } catch {
      flash.error("The vessel could not be saved. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <FormShell embedded={embedded} onSubmit={submit} className="space-y-4 rounded-xl border bg-white p-5 text-sm">
      <FieldError msg={fe.errors.customerUserId} />
      <label className="block">
        <span className="mb-1 block text-slate-600">Vessel type</span>
        <select
          id="vessel-type"
          aria-label="Vessel type"
          className="w-full rounded-lg border border-slate-300 px-3 py-2"
          value={vesselTypeId}
          onChange={(e) => {
            setVesselTypeId(e.target.value);
            fe.clearAll();
          }}
        >
          {types.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </label>

      <label className="block">
        <span className="mb-1 block text-slate-600">Name</span>
        <input
          id="vessel-name"
          className="w-full rounded-lg border border-slate-300 px-3 py-2"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Sea Otter"
        />
      </label>

      <label className="block">
        <span className="mb-1 block text-slate-600">
          Length (ft)<span className="text-red-500"> *</span>
        </span>
        <input
          id="vessel-length"
          type="number"
          step="any"
          className={`w-full rounded-lg border px-3 py-2 ${fieldBorder(fe.errors.length)}`}
          value={length}
          onChange={(e) => {
            fe.clearField("length");
            setLength(e.target.value);
          }}
        />
        <FieldError msg={fe.errors.length} />
      </label>

      <label className="flex items-center gap-2">
        <input
          id="vessel-commercial"
          type="checkbox"
          checked={commercial}
          onChange={(e) => setCommercial(e.target.checked)}
        />
        <span className="text-slate-600">Used commercially?</span>
      </label>

      {visibleFields.map((f) => (
        <DynamicField
          key={f.key}
          field={{
            key: f.key,
            label: f.label,
            type: f.type as FieldKind,
            required: effRequired(f.requirement, commercial, f.requiredCommercialOnly),
            options: f.options,
            config: f.config as DocumentConfig | undefined,
          }}
          value={fieldValues[f.key]}
          onChange={(v) => setFieldValue(f.key, v)}
          error={fe.errors[`field.${f.key}`]}
          onDocumentBusyChange={(active) => setUploads((current) => ({ ...current, [f.key]: active }))}
          documentCustomerUserId={adminCustomerUserId}
          idPrefix="vessel-field"
        />
      ))}

      {insuranceVisible && (
        <div className="space-y-2">
          <label className="block">
            <span className="mb-1 block text-slate-600">
              Insurance policy{insuranceRequired && <span className="text-red-500"> *</span>}
            </span>
            <select
              id="vessel-insurance"
              aria-label="Insurance policy"
              className={`w-full rounded-lg border px-3 py-2 ${fieldBorder(fe.errors.insurance)}`}
              value={insuranceId}
              onChange={(e) => {
                fe.clearField("insurance");
                setInsuranceId(e.target.value);
              }}
            >
              <option value="">— none —</option>
              {policies.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.insuredName}
                </option>
              ))}
            </select>
            <FieldError msg={fe.errors.insurance} />
          </label>
          {adminCustomerUserId ? (
            <p className="text-xs text-slate-500">
              Only this customer's policies already shared with this municipality are available.
              {insuranceRequired && policies.length === 0 && " The customer must add and share the required policy before you save this vessel."}
            </p>
          ) : <><Link to="/account/insurance" className="text-xs underline mr-3" style={{ color: brand }}>
            Manage policies
          </Link>
          {showPolicyForm ? (
            <PolicyForm embedded
              brand={brand}
              onCancel={() => setShowPolicyForm(false)}
              onSaved={(p) => {
                onPolicyAdded(p);
                void reloadPolicies();
                setInsuranceId(p.id);
                fe.clearField("insurance");
                setShowPolicyForm(false);
              }}
            />
          ) : (
            <button
              type="button"
              className="text-sm underline"
              style={{ color: brand }}
              onClick={() => setShowPolicyForm(true)}
            >
              Add a policy
            </button>
          )}</>}
        </div>
      )}

      <div className="flex gap-2 pt-2">
        <Button
          type={embedded ? "button" : "submit"}
          onClick={embedded ? () => void submit() : undefined}
          disabled={busy || uploading}
          style={{ background: brand }}
        >
          {uploading ? "Uploading…" : busy ? "Saving…" : "Save vessel"}
        </Button>
        <Button type="button" variant="secondary" onClick={onCancel} disabled={busy || uploading}>
          Cancel
        </Button>
      </div>
    </FormShell>
  );
}
