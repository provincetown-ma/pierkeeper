import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { PageShell } from "../ui/PageShell";
import { Button } from "../ui/Button";
import { PolicyForm } from "../account/PolicyForm";
import { StateGlyph } from "../tideline/StateGlyph";

type InsurancePolicy = components["schemas"]["InsurancePolicy"];

const TODAY = () => new Date().toISOString().slice(0, 10);

/** A range string like "2024-01-01 – 2025-01-01", or "—" when neither date is set. */
function dateRange(p: InsurancePolicy): string {
  const f = p.effectiveDate ?? "";
  const e = p.expiryDate ?? "";
  if (!f && !e) return "—";
  return `${f || "?"} – ${e || "?"}`;
}

export default function MyInsurance() {
  usePageTitle("My insurance");
  const brand = useBrand();
  const flash = useFlash();

  const [policies, setPolicies] = useState<InsurancePolicy[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);

  // Inline master-detail: list ↔ form. `editing` holds the policy under edit (null = create).
  const [mode, setMode] = useState<"list" | "form">("list");
  const [editing, setEditing] = useState<InsurancePolicy | null>(null);

  const load = useCallback(async () => {
    const res = await api.GET("/insurance-policies/mine");
    if (!res.response.ok) {
      setLoadError(true);
      setLoaded(true);
      return;
    }
    setPolicies((res.data as InsurancePolicy[]) ?? []);
    setLoaded(true);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const startAdd = () => {
    setEditing(null);
    setMode("form");
  };
  const startEdit = (p: InsurancePolicy) => {
    setEditing(p);
    setMode("form");
  };
  const returnToList = () => {
    setMode("list");
    setEditing(null);
  };

  async function remove(p: InsurancePolicy) {
    if (
      !window.confirm("Delete this insurance policy? It will be removed from any vessels using it.")
    )
      return;
    await apiCall(
      () => api.DELETE("/insurance-policies/{id}", { params: { path: { id: p.id } } }),
      {
        flash,
        success: "Policy deleted.",
        onSuccess: () => void load(),
      },
    );
  }

  return (
    <PageShell
      title="My insurance"
      subtitle="Manage the insurance policies you can link to your vessels. A policy entered once can be reused across your fleet."
      backLink={{ to: "/account/vessels", label: "Back to my vessels" }}
    >
      {!loaded ? (
        <p className="text-sm text-tideline-muted">Loading…</p>
      ) : loadError ? (
        <p className="text-sm text-tideline-muted">
          Couldn't load your insurance policies. Please try again.
        </p>
      ) : mode === "form" ? (
        <PolicyForm
          key={editing?.id ?? "new"}
          editing={editing}
          brand={brand}
          submitLabel="Add policy"
          onSaved={() => {
            void load();
            if (!editing) returnToList();
          }}
          onDone={returnToList}
          onCancel={returnToList}
        />
      ) : (
        <div className="space-y-4">
          <div className="flex justify-end">
            <Button onClick={startAdd}>Add a policy</Button>
          </div>
          {policies.length === 0 ? (
            <p className="text-sm text-tideline-muted">No insurance policies yet.</p>
          ) : (
            <ul className="divide-y divide-tideline-line rounded-xl border border-tideline-line bg-tideline-paper">
              {policies.map((p) => {
                const expired = !!p.expiryDate && p.expiryDate < TODAY();
                return (
                  <li key={p.id} className="flex items-center justify-between px-4 py-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 truncate font-medium text-tideline-abyss">
                        <span>{p.insuredName}</span>
                        {expired && <StateGlyph state="lapses_soon" label="Expired" size="sm" />}
                      </div>
                      <div className="text-sm text-tideline-slate">
                        {[p.provider, p.policyNumber].filter(Boolean).join(" · ") || "—"}
                      </div>
                      <div className="tideline-tabular text-xs text-tideline-muted">{dateRange(p)}</div>
                    </div>
                    <div className="ml-3 flex shrink-0 gap-2">
                      <Button variant="secondary" size="sm" onClick={() => startEdit(p)}>
                        Edit
                      </Button>
                      <Button variant="secondary" size="sm" onClick={() => void remove(p)}>
                        Delete
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="text-xs text-tideline-muted">
            Link these to your boats from{" "}
            <Link to="/account/vessels" className="font-medium text-tideline-abyss underline hover:text-tideline-magenta">
              My vessels
            </Link>
            .
          </p>
        </div>
      )}
    </PageShell>
  );
}
