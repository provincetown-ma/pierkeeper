import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { PageShell } from "../ui/PageShell";
import { Button } from "../ui/Button";
import { CustomerSearch } from "../people/CustomerPicker";
import { VesselForm } from "../account/VesselForm";
import { serverMessage } from "../lib/apiCall";

type AdminUser = components["schemas"]["AdminUser"];
type VesselType = components["schemas"]["VesselType"];
type InsurancePolicy = components["schemas"]["InsurancePolicy"];

export default function AdminVesselCreate() {
  usePageTitle("Add vessel");
  const navigate = useNavigate();
  const brand = useBrand();
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [types, setTypes] = useState<VesselType[]>([]);
  const [ownerUnknown, setOwnerUnknown] = useState(false);
  const [customer, setCustomer] = useState<AdminUser | null>(null);
  const [policies, setPolicies] = useState<InsurancePolicy[] | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [policyError, setPolicyError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [policyAttempt, setPolicyAttempt] = useState(0);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    setLoaded(false);
    setError("");
    void (async () => {
      try {
        const [people, catalog] = await Promise.all([api.GET("/admin/users"), api.GET("/vessel-types")]);
        if (!people.response.ok || !catalog.response.ok)
          throw new Error(serverMessage(people.error ?? catalog.error) ?? "The customers and vessel types could not be loaded.");
        if (!active) return;
        setUsers((people.data ?? []).filter((u) => u.status === "active"));
        setTypes(catalog.data ?? []);
        setLoaded(true);
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : "The form could not be loaded.");
      }
    })();
    return () => { active = false; };
  }, [attempt]);

  useEffect(() => {
    if (!customer) return;
    let active = true;
    setPolicies(null);
    setPolicyError("");
    void (async () => {
      try {
        const res = await api.GET("/admin/users/{id}/insurance", { params: { path: { id: customer.id } } });
        if (!res.response.ok) throw new Error(serverMessage(res.error) ?? "This customer's insurance could not be loaded.");
        if (active) setPolicies((res.data ?? []).filter((p) => !p.removedAt));
      } catch (err) {
        if (active) setPolicyError(err instanceof Error ? err.message : "Insurance could not be loaded.");
      }
    })();
    return () => { active = false; };
  }, [customer, policyAttempt]);

  return (
    <PageShell title="Add vessel" backLink={{ to: "/console/vessels", label: "All vessels" }}>
      <div className="mt-5 space-y-5">
        <p className="text-sm text-slate-600">Choose an existing customer, or record a vessel whose owner is unknown. This does not issue a permit.</p>
        {error ? <div role="alert" className="space-y-2 text-sm text-red-700">
          <p>{error}</p><Button variant="secondary" onClick={() => setAttempt((n) => n + 1)}>Try again</Button>
        </div> : !loaded ? <p role="status" className="text-sm text-slate-500">Loading customers and vessel types…</p>
        : types.length === 0 ? <p className="text-sm text-slate-600">Add an active vessel type in Vessel types before you add a vessel.</p>
        : ownerUnknown ? <>
          <section className="rounded-xl border bg-white p-5 space-y-3" aria-label="Unknown owner">
            <h2 className="font-medium text-slate-800">Owner unknown</h2>
            <p className="text-sm text-slate-600">Record the vessel for this municipality. Insurance and owner documents need an identified owner.</p>
            <Button variant="secondary" disabled={saving} onClick={() => setOwnerUnknown(false)}>Choose customer instead</Button>
          </section>
          <VesselForm key="owner-unknown" ownerUnknown types={types} policies={[]} editing={null}
            brand={brand} onPolicyAdded={() => {}} reloadPolicies={async () => {}}
            onBusyChange={setSaving} onCancel={() => navigate("/console/vessels")} onSaved={() => navigate("/console/vessels")} />
        </> : !customer ? <section className="rounded-xl border bg-white p-5 space-y-3" aria-label="Choose customer">
          <h2 className="font-medium text-slate-800">Customer</h2>
          {users.length > 0 ? <CustomerSearch users={users} brand={brand} onPick={(u) => { setPolicies(null); setCustomer(u); }} />
            : <p className="text-sm text-slate-600">There are no active customers at this municipality.</p>}
          <Button variant="secondary" onClick={() => setOwnerUnknown(true)}>Owner unknown</Button>
        </section> : <>
          <section className="rounded-xl border bg-white p-5 flex items-center justify-between gap-3" aria-label="Selected customer">
            <div className="min-w-0 text-sm">
              <p className="text-slate-500">Customer</p>
              <p className="font-medium text-slate-800 wrap-break-word">{customer.displayName || customer.email}</p>
              {customer.displayName && <p className="text-slate-500 break-all">{customer.email}</p>}
            </div>
            <Button variant="secondary" disabled={saving} onClick={() => { setCustomer(null); setPolicies(null); }}>Change customer</Button>
          </section>
          {policyError ? <div role="alert" className="space-y-2 text-sm text-red-700">
            <p>{policyError}</p><Button variant="secondary" onClick={() => setPolicyAttempt((n) => n + 1)}>Try again</Button>
          </div> : policies === null ? <p role="status" className="text-sm text-slate-500">Loading customer insurance…</p>
          : <VesselForm key={customer.id} adminCustomerUserId={customer.id} types={types} policies={policies} editing={null}
              brand={brand} onPolicyAdded={() => {}} reloadPolicies={async () => {}}
              onBusyChange={setSaving} onCancel={() => navigate("/console/vessels")} onSaved={() => navigate("/console/vessels")} />}
        </>}
      </div>
    </PageShell>
  );
}
