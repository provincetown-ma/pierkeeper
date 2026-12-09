import { useCallback, useEffect, useState } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { fieldBorder, FieldError } from "../lib/formErrors";
import { Button } from "../ui/Button";
import { VesselForm } from "./VesselForm";

type Vessel = components["schemas"]["Vessel"];
type VesselType = components["schemas"]["VesselType"];
type InsurancePolicy = components["schemas"]["InsurancePolicy"];

/**
 * Pick one of the boater's saved vessels, or add a new one inline.
 *
 * Permit types that require a vessel (kayak rack, dry storage, dock space, dinghy dock,
 * mooring) need a boat named before the application can be judged — and for per-foot
 * pricing the boat's length IS the price. Sending the applicant away to /account/vessels
 * to create one would lose the half-filled application, so the full vessel form is
 * embedded here and the newly saved boat is selected automatically.
 *
 * Vessels are global (identity-owned), so a boat added here is reusable at every
 * municipality the person applies to.
 */
export function VesselPicker({
  value,
  onChange,
  required,
  error,
}: {
  value: string | null;
  onChange: (vesselId: string | null, vessel: Vessel | null) => void;
  required?: boolean;
  error?: string;
}) {
  const brand = useBrand();
  const [vessels, setVessels] = useState<Vessel[]>([]);
  const [types, setTypes] = useState<VesselType[]>([]);
  const [policies, setPolicies] = useState<InsurancePolicy[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [adding, setAdding] = useState(false);

  const loadPolicies = useCallback(async () => {
    const { data } = await api.GET("/insurance-policies/mine", {});
    setPolicies(data ?? []);
  }, []);

  const load = useCallback(async () => {
    const [mine, vt] = await Promise.all([
      api.GET("/vessels/mine", {}),
      api.GET("/vessel-types", {}),
    ]);
    setVessels(mine.data ?? []);
    setTypes(vt.data ?? []);
    await loadPolicies();
    setLoaded(true);
    // With exactly one boat and nothing chosen yet, choose it — the common case is a
    // boater with a single vessel, and making them pick it adds a step for no decision.
    const list = mine.data ?? [];
    if (!value && list.length === 1) onChange(list[0].id, list[0]);
    // Adding is the only way forward when there are no saved vessels at all.
    if (list.length === 0) setAdding(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadPolicies]);

  useEffect(() => { void load(); }, [load]);

  if (!loaded) return <p className="text-sm text-slate-400">Loading your boats…</p>;

  return (
    <div className="space-y-2">
      <label className="block">
        <span className="block text-sm text-slate-600 mb-1">
          Boat{required ? " *" : ""}
        </span>
        {vessels.length === 0 && (
          // Without this the empty state reads as a broken picker: a "Boat *" label with
          // no dropdown under it and an add-form appearing unbidden.
          <p className="text-xs text-slate-500 mb-2">
            You don't have any boats saved yet — add one below and it'll be selected for
            this application. It's saved to your account for next time, at every
            municipality you apply to.
          </p>
        )}
        {vessels.length > 0 && (
          <select
            className={`w-full rounded-lg border px-3 py-2 ${fieldBorder(error)}`}
            value={value ?? ""}
            onChange={(e) => {
              const v = vessels.find((x) => x.id === e.target.value) ?? null;
              onChange(v?.id ?? null, v);
            }}
          >
            <option value="">Choose a boat…</option>
            {vessels.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name} · {v.typeName} · {v.lengthFt} ft
              </option>
            ))}
          </select>
        )}
        <FieldError msg={error} />
      </label>

      {!adding ? (
        <button
          type="button"
          className="text-sm underline"
          style={{ color: brand }}
          onClick={() => setAdding(true)}
        >
          + Add a different boat
        </button>
      ) : (
        <div className="rounded-lg border border-slate-200 p-3">
          <p className="text-sm font-medium text-slate-700 mb-2">
            {vessels.length === 0 ? "Add your boat" : "Add a boat"}
          </p>
          <VesselForm
            embedded
            types={types}
            policies={policies}
            editing={null}
            brand={brand}
            onPolicyAdded={(p) => setPolicies((cur) => [...cur, p])}
            reloadPolicies={loadPolicies}
            onSaved={(saved) => {
              setAdding(false);
              void (async () => {
                const { data } = await api.GET("/vessels/mine", {});
                const list = data ?? [];
                setVessels(list);
                // Select what they just added: they added it in order to use it here.
                const pick = saved ?? list[list.length - 1] ?? null;
                if (pick) onChange(pick.id, pick);
              })();
            }}
            onCancel={() => setAdding(false)}
          />
        </div>
      )}
    </div>
  );
}
