import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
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
import { PolicyForm } from "../account/PolicyForm";
import { VesselForm, effVisible, effRequired } from "../account/VesselForm";

type Vessel = components["schemas"]["Vessel"];
type VesselType = components["schemas"]["VesselType"];
type VesselTypeField = components["schemas"]["VesselTypeField"];
type InsurancePolicy = components["schemas"]["InsurancePolicy"];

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
