import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useAuth } from "../auth/AuthProvider";
import { useBrand } from "../auth/ui";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { useFormErrors, fieldBorder, FieldError } from "../lib/formErrors";
import { PageShell } from "../ui/PageShell";
import { Button } from "../ui/Button";
import { DynamicField, type FieldKind } from "../ui/DynamicField";

type Vessel = components["schemas"]["Vessel"];
type VesselType = components["schemas"]["VesselType"];
type VesselTypeField = components["schemas"]["VesselTypeField"];
type InsurancePolicy = components["schemas"]["InsurancePolicy"];

// A field/insurance "show" rule is visible when always-on, or commercial-only and the
// boater has flagged the vessel as commercial. (insurance_show also allows "never".)
const effVisible = (show: string, commercial: boolean) =>
  show === "always" || (show === "commercial" && commercial);
// A requirement is effective when unconditionally required, or required-if-commercial and flagged.
const effRequired = (req: string, commercial: boolean) =>
  req === "required" || (req === "required_if_commercial" && commercial);

export default function MyVessels() {
  usePageTitle("My vessels");
  const { me } = useAuth();
  const brand = useBrand();
  const flash = useFlash();

  const [types, setTypes] = useState<VesselType[]>([]);
  const [vessels, setVessels] = useState<Vessel[]>([]);
  const [policies, setPolicies] = useState<InsurancePolicy[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);

  // Inline master-detail: list ↔ form. `editing` holds the vessel under edit (null = create).
  const [mode, setMode] = useState<"list" | "form">("list");
  const [editing, setEditing] = useState<Vessel | null>(null);

  const loadVessels = useCallback(async () => {
    const res = await api.GET("/vessels/mine");
    setVessels((res.data as Vessel[]) ?? []);
  }, []);

  const loadPolicies = useCallback(async () => {
    const res = await api.GET("/insurance-policies/mine");
    setPolicies((res.data as InsurancePolicy[]) ?? []);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [typesRes, vesselsRes, policiesRes] = await Promise.all([
        api.GET("/vessel-types"),
        api.GET("/vessels/mine"),
        api.GET("/insurance-policies/mine"),
      ]);
      if (cancelled) return;
      if (!typesRes.response.ok) {
        setLoadError(true);
        setLoaded(true);
        return;
      }
      setTypes((typesRes.data as VesselType[]) ?? []);
      setVessels((vesselsRes.data as Vessel[]) ?? []);
      setPolicies((policiesRes.data as InsurancePolicy[]) ?? []);
      setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const startAdd = () => {
    setEditing(null);
    setMode("form");
  };
  const startEdit = (v: Vessel) => {
    setEditing(v);
    setMode("form");
  };
  const returnToList = () => {
    setMode("list");
    setEditing(null);
  };

  async function remove(v: Vessel) {
    await apiCall(() => api.DELETE("/vessels/{id}", { params: { path: { id: v.id } } }), {
      flash,
      success: "Vessel removed.",
      onSuccess: () => void loadVessels(),
    });
  }

  return (
    <PageShell
      title="My vessels"
      subtitle="Register the boats you keep in the harbor. The harbormaster uses these on your mooring and permit applications."
      backLink={{ to: "/", label: "Back to map" }}
    >
      {!loaded ? (
        <p className="text-slate-400 text-sm">Loading…</p>
      ) : loadError ? (
        <p className="text-slate-400 text-sm">Couldn't load your vessels. Please try again.</p>
      ) : mode === "form" ? (
        <VesselForm
          key={editing?.id ?? "new"}
          types={types}
          policies={policies}
          editing={editing}
          brand={brand}
          onPolicyAdded={(p) => setPolicies((ps) => [p, ...ps])}
          reloadPolicies={loadPolicies}
          onSaved={() => {
            void loadVessels();
            returnToList();
          }}
          onCancel={returnToList}
        />
      ) : (
        <div className="space-y-4">
          <div className="flex justify-end">
            <Button onClick={startAdd}>Add a vessel</Button>
          </div>
          {vessels.length === 0 ? (
            <p className="text-slate-400 text-sm">
              You haven't registered any vessels yet, {me?.displayName ?? "boater"}.
            </p>
          ) : (
            <ul className="divide-y rounded-xl border bg-white">
              {vessels.map((v) => (
                <li key={v.id} className="flex items-center justify-between px-4 py-3">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-800 truncate">
                      {v.name || "(unnamed)"}{" "}
                      {v.commercial && (
                        <span className="ml-1 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-700">
                          commercial
                        </span>
                      )}
                    </div>
                    <div className="text-sm text-slate-500">
                      {v.typeName} · {v.lengthFt} ft
                    </div>
                  </div>
                  <div className="ml-3 flex shrink-0 gap-2">
                    <Button variant="secondary" size="sm" onClick={() => startEdit(v)}>
                      Edit
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => void remove(v)}>
                      Delete
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </PageShell>
  );
}

function VesselForm({
  types,
  policies,
  editing,
  brand,
  onPolicyAdded,
  reloadPolicies,
  onSaved,
  onCancel,
}: {
  types: VesselType[];
  policies: InsurancePolicy[];
  editing: Vessel | null;
  brand: string;
  onPolicyAdded: (p: InsurancePolicy) => void;
  reloadPolicies: () => Promise<void>;
  onSaved: () => void;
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
      out[k] = typeof v === "boolean" || v == null ? v : String(v);
    }
    return out;
  });
  const [showPolicyForm, setShowPolicyForm] = useState(false);
  const [busy, setBusy] = useState(false);

  const type = useMemo(() => types.find((t) => t.id === vesselTypeId), [types, vesselTypeId]);

  // Only the fields that are effectively visible for the current commercial flag.
  const visibleFields = useMemo<VesselTypeField[]>(
    () => (type?.fields ?? []).filter((f) => effVisible(f.show, commercial)),
    [type, commercial],
  );

  const insuranceVisible = !!type && effVisible(type.insuranceShow, commercial);
  const insuranceRequired = !!type && effRequired(type.insuranceRequired, commercial);

  const setFieldValue = (key: string, v: unknown) => {
    fe.clearField(`field.${key}`);
    setFieldValues((s) => ({ ...s, [key]: v }));
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    fe.clearAll();

    const errs: Record<string, string> = {};
    const lenNum = Number(length);
    if (length.trim() === "" || !Number.isFinite(lenNum) || lenNum <= 0)
      errs.length = "Length (ft) is required and must be greater than 0.";

    for (const f of visibleFields) {
      if (effRequired(f.requirement, commercial) && f.type !== "boolean") {
        const v = fieldValues[f.key];
        if (typeof v !== "string" || v.trim() === "") errs[`field.${f.key}`] = "This field is required.";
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
              : document.getElementById(`vessel-${firstKey.replace(/\./g, "-")}`);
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
      if (f.type === "boolean") outValues[f.key] = !!v;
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

    await apiCall(
      () =>
        editing
          ? api.PUT("/vessels/{id}", { params: { path: { id: editing.id } }, body })
          : api.POST("/vessels", { body }),
      {
        flash,
        success: editing ? "Vessel updated." : "Vessel added.",
        errors: { 400: "Please check the highlighted fields and try again." },
        onSuccess: () => onSaved(),
      },
    );
    setBusy(false);
  }

  return (
    <form onSubmit={submit} className="space-y-4 rounded-xl border bg-white p-5 text-sm">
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
            required: effRequired(f.requirement, commercial),
            options: f.options,
          }}
          value={fieldValues[f.key]}
          onChange={(v) => setFieldValue(f.key, v)}
          error={fe.errors[`field.${f.key}`]}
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
          {showPolicyForm ? (
            <PolicyForm
              brand={brand}
              onCancel={() => setShowPolicyForm(false)}
              onCreated={(p) => {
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
          )}
        </div>
      )}

      <div className="flex gap-2 pt-2">
        <Button type="submit" disabled={busy} style={{ background: brand }}>
          {busy ? "Saving…" : "Save vessel"}
        </Button>
        <Button type="button" variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function PolicyForm({
  brand,
  onCreated,
  onCancel,
}: {
  brand: string;
  onCreated: (p: InsurancePolicy) => void;
  onCancel: () => void;
}) {
  const flash = useFlash();
  const [insuredName, setInsuredName] = useState("");
  const [provider, setProvider] = useState("");
  const [policyNumber, setPolicyNumber] = useState("");
  const [effectiveDate, setEffectiveDate] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [busy, setBusy] = useState(false);

  async function save() {
    if (busy) return;
    if (insuredName.trim() === "") {
      flash.error("Insured name is required.");
      return;
    }
    setBusy(true);
    const body: components["schemas"]["InsurancePolicyInput"] = {
      insuredName: insuredName.trim(),
      provider: provider.trim(),
      policyNumber: policyNumber.trim(),
      effectiveDate: effectiveDate || null,
      expiryDate: expiryDate || null,
    };
    await apiCall(() => api.POST("/insurance-policies", { body }), {
      flash,
      success: "Policy added.",
      onSuccess: (data) => {
        if (data) onCreated(data as InsurancePolicy);
      },
    });
    setBusy(false);
  }

  return (
    <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
      <input
        className="w-full rounded-lg border border-slate-300 px-3 py-2"
        placeholder="Insured name *"
        value={insuredName}
        onChange={(e) => setInsuredName(e.target.value)}
      />
      <input
        className="w-full rounded-lg border border-slate-300 px-3 py-2"
        placeholder="Provider"
        value={provider}
        onChange={(e) => setProvider(e.target.value)}
      />
      <input
        className="w-full rounded-lg border border-slate-300 px-3 py-2"
        placeholder="Policy number"
        value={policyNumber}
        onChange={(e) => setPolicyNumber(e.target.value)}
      />
      <div className="flex gap-2">
        <label className="flex-1 text-xs text-slate-500">
          Effective
          <input
            type="date"
            className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1"
            value={effectiveDate}
            onChange={(e) => setEffectiveDate(e.target.value)}
          />
        </label>
        <label className="flex-1 text-xs text-slate-500">
          Expiry
          <input
            type="date"
            className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1"
            value={expiryDate}
            onChange={(e) => setExpiryDate(e.target.value)}
          />
        </label>
      </div>
      <div className="flex gap-2">
        <Button type="button" onClick={() => void save()} disabled={busy} style={{ background: brand }}>
          {busy ? "Saving…" : "Save policy"}
        </Button>
        <Button type="button" variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
