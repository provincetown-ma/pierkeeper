import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverMessage } from "../lib/apiCall";
import { formatMoment } from "../lib/format";
import { PageShell } from "../ui/PageShell";
import { Button } from "../ui/Button";
import { Tabs } from "../ui/Tabs";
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
  const [view, setView] = useState<"active" | "archived">("active");
  const [archived, setArchived] = useState<InsurancePolicy[] | null>(null);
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

  const loadArchived = useCallback(async () => {
    const { data, response } = await api.GET("/insurance-policies/mine", {
      params: { query: { archived: true } },
    });
    if (!response.ok) {
      flash.error("Couldn't load archived insurance policies.");
      setArchived([]);
      return;
    }
    setArchived((data as InsurancePolicy[]) ?? []);
  }, [flash]);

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
    if (!window.confirm("Remove this insurance policy? You can restore it from Archived.")) return;
    await apiCall(
      () => api.DELETE("/insurance-policies/{id}", { params: { path: { id: p.id } } }),
      {
        flash,
        success: "Policy removed.",
        onSuccess: () => {
          void load();
          if (view === "archived") void loadArchived();
        },
      },
    );
  }

  async function restorePolicy(p: InsurancePolicy) {
    const { data, error, response } = await api.POST("/insurance-policies/{id}/restore", {
      params: { path: { id: p.id } },
    });
    if (response.ok && data) {
      flash.success("Policy restored.");
      await Promise.all([load(), loadArchived()]);
      return;
    }
    flash.error(serverMessage(error) ?? "Couldn't restore that insurance policy.");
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
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Tabs
              label="Insurance policy view"
              brand={brand}
              value={view}
              onChange={(k) => {
                setView(k);
                if (k === "archived") void loadArchived();
              }}
              tabs={[
                { key: "active", label: "Active" },
                { key: "archived", label: "Archived" },
              ]}
            />
            {view === "active" && <Button onClick={startAdd}>Add a policy</Button>}
          </div>
          {view === "archived" ? (
            archived === null ? (
              <p className="text-sm text-tideline-muted">Loading…</p>
            ) : archived.length === 0 ? (
              <p className="text-sm text-tideline-muted">No archived insurance policies.</p>
            ) : (
              <ul
                className="divide-y divide-tideline-line rounded-xl border border-tideline-line bg-tideline-paper"
                aria-label="Archived insurance policies"
              >
                {archived.map((p) => {
                  const expired = !!p.expiryDate && p.expiryDate < TODAY();
                  return (
                    <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 truncate font-medium text-tideline-abyss">
                          <span>{p.insuredName}</span>
                          {expired && <StateGlyph state="lapses_soon" label="Expired" size="sm" />}
                        </div>
                        <div className="text-sm text-tideline-slate">
                          {[p.provider, p.policyNumber].filter(Boolean).join(" · ") || "—"}
                        </div>
                        <div className="tideline-tabular text-xs text-tideline-muted">
                          {dateRange(p)} · Removed {formatMoment(p.removedAt)}
                        </div>
                      </div>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => void restorePolicy(p)}
                      >
                        Restore
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )
          ) : policies.length === 0 ? (
            <p className="text-sm text-tideline-muted">No insurance policies yet.</p>
          ) : (
            <ul className="divide-y divide-tideline-line rounded-xl border border-tideline-line bg-tideline-paper">
              {policies.map((p) => {
                const expired = !!p.expiryDate && p.expiryDate < TODAY();
                return (
                  <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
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
