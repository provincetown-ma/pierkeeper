import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useAuth } from "../auth/AuthProvider";
import { useBrand } from "../auth/ui";
import { PageShell } from "../ui/PageShell";
import { Button } from "../ui/Button";
import { RowLink } from "../ui/RowLink";
import { VesselForm } from "../account/VesselForm";
import { VesselAvatar } from "../vessels/VesselAvatar";
import { vesselPagePath } from "../vessels/photoUrl";

type Vessel = components["schemas"]["Vessel"];
type VesselType = components["schemas"]["VesselType"];
type InsurancePolicy = components["schemas"]["InsurancePolicy"];

/**
 * MyVessels lists the person's vessels. Each row opens the vessel page (the details, the
 * photos, the remove action live there — convention #15). "Add a vessel" keeps the inline
 * form and, once saved, opens the new vessel's page so the person can add photos at once.
 */
export default function MyVessels() {
  usePageTitle("My vessels");
  const { me } = useAuth();
  const brand = useBrand();
  const navigate = useNavigate();

  const [types, setTypes] = useState<VesselType[]>([]);
  const [vessels, setVessels] = useState<Vessel[]>([]);
  const [policies, setPolicies] = useState<InsurancePolicy[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [adding, setAdding] = useState(false);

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

  return (
    <PageShell
      title="My vessels"
      subtitle="Register the boats you keep in the harbor. The harbormaster uses these on your mooring and permit applications."
    >
      {!loaded ? (
        <p className="text-sm text-tideline-muted">Loading…</p>
      ) : loadError ? (
        <p className="text-sm text-tideline-muted">Couldn't load your vessels. Please try again.</p>
      ) : adding ? (
        <VesselForm
          key="new"
          types={types}
          policies={policies}
          editing={null}
          brand={brand}
          onPolicyAdded={(p) => setPolicies((ps) => [p, ...ps])}
          reloadPolicies={loadPolicies}
          onSaved={(saved) => {
            if (saved) {
              navigate(vesselPagePath("personal", saved.id));
              return;
            }
            void loadVessels();
            setAdding(false);
          }}
          onCancel={() => setAdding(false)}
        />
      ) : (
        <div className="space-y-4">
          <div className="flex justify-end">
            <Button onClick={() => setAdding(true)}>Add a vessel</Button>
          </div>
          {vessels.length === 0 ? (
            <p className="text-sm text-tideline-muted">
              You haven't registered any vessels yet, {me?.displayName ?? "customer"}.
            </p>
          ) : (
            <ul className="divide-y divide-tideline-line rounded-xl border border-tideline-line bg-tideline-paper">
              {vessels.map((v) => (
                <RowLink key={v.id} to={vesselPagePath("personal", v.id)}>
                  <div className="flex items-center gap-3">
                    <VesselAvatar vessel={v} mode="personal" size="sm" />
                    <div className="min-w-0">
                      <div className="truncate font-medium text-tideline-abyss">
                        {v.name || "(unnamed)"}{" "}
                        {v.commercial && (
                          <span className="ml-1 rounded-sm border border-tideline-line bg-tideline-fog px-1.5 py-0.5 text-xs font-medium text-tideline-slate">
                            commercial
                          </span>
                        )}
                      </div>
                      <div className="tideline-tabular text-sm text-tideline-slate">
                        {v.typeName} · {v.lengthFt} ft
                      </div>
                    </div>
                  </div>
                </RowLink>
              ))}
            </ul>
          )}
        </div>
      )}
    </PageShell>
  );
}
