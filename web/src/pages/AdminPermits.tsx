import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { apiCall } from "../lib/apiCall";
import { useFlash } from "../flash/FlashProvider";
import { PageShell } from "../ui/PageShell";
import { Card } from "../ui/Card";
import { PermitStatusBadge } from "./MyApplications";

type Permit = components["schemas"]["Permit"];

// Status filter buttons. "conditional" is a synthetic facet matching conditional===true
// regardless of the lifecycle status; the rest match the permit's `status`.
const STATUS_FILTERS = ["all", "active", "expired", "revoked", "conditional"] as const;
type StatusFilter = (typeof STATUS_FILTERS)[number];

// A permit's year is derived from periodStart (fallback periodEnd); a permit with neither
// has no year and is excluded from a specific-year filter.
function permitYear(p: Permit): string | null {
  const d = p.periodStart || p.periodEnd;
  if (!d) return null;
  return d.slice(0, 4);
}

function periodLabel(p: Permit): string {
  if (!p.periodStart && !p.periodEnd) return "—";
  return `${p.periodStart ?? "—"} → ${p.periodEnd ?? "—"}`;
}

export default function AdminPermits() {
  usePageTitle("Permits");
  const flash = useFlash();
  const [permits, setPermits] = useState<Permit[] | null>(null);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [year, setYear] = useState("all");
  const [type, setType] = useState("all");
  // Per-permit draft permit-number for the inline "Assign #" control (keyed by permit id).
  const [numberDraft, setNumberDraft] = useState<Record<string, string>>({});

  async function load() {
    const { data } = await api.GET("/admin/permits");
    setPermits((data as Permit[]) ?? []);
  }

  useEffect(() => {
    void load();
  }, []);

  // Distinct year + type options, derived from the data (years sorted desc).
  const years = useMemo(() => {
    const set = new Set<string>();
    (permits ?? []).forEach((p) => {
      const y = permitYear(p);
      if (y) set.add(y);
    });
    return [...set].sort((a, b) => b.localeCompare(a));
  }, [permits]);

  const types = useMemo(() => {
    const set = new Set<string>();
    (permits ?? []).forEach((p) => set.add(p.permitTypeName));
    return [...set].sort();
  }, [permits]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (permits ?? []).filter((p) => {
      if (q) {
        const hay = [p.permitNumber, p.holderName, p.holderEmail, p.permitTypeName]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (status === "conditional") {
        if (!p.conditional) return false;
      } else if (status !== "all") {
        if (p.status !== status) return false;
      }
      if (year !== "all" && permitYear(p) !== year) return false;
      if (type !== "all" && p.permitTypeName !== type) return false;
      return true;
    });
  }, [permits, query, status, year, type]);

  async function assignNumber(id: string) {
    const permitNumber = (numberDraft[id] ?? "").trim();
    if (!permitNumber) return;
    await apiCall(
      () => api.POST("/admin/permits/{id}/assign-number", { params: { path: { id } }, body: { permitNumber } }),
      {
        flash,
        success: "Permit number assigned.",
        onSuccess: () => {
          setNumberDraft((d) => {
            const next = { ...d };
            delete next[id];
            return next;
          });
          void load();
        },
      },
    );
  }

  async function revoke(id: string) {
    if (!window.confirm("Revoke this permit? This frees the slot.")) return;
    await apiCall(
      () => api.POST("/admin/permits/{id}/revoke", { params: { path: { id } } }),
      { flash, success: "Permit revoked.", onSuccess: () => void load() },
    );
  }

  return (
    <PageShell title="Permits" backLink={{ to: "/", label: "Harbor" }} maxWidth="max-w-4xl">
      {permits === null ? (
        <p className="text-sm text-slate-400">Loading…</p>
      ) : (
        <>
          <div className="mb-4 space-y-3">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search permit #, person, type…"
              aria-label="Search permits"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-slate-400 focus:outline-none"
            />
            <div className="flex flex-wrap items-center gap-2">
              {STATUS_FILTERS.map((s) => (
                <button
                  key={s}
                  onClick={() => setStatus(s)}
                  aria-pressed={status === s}
                  className={`rounded-full px-3 py-1 text-xs font-medium capitalize ${
                    status === s ? "bg-slate-800 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <label className="flex items-center gap-1 text-slate-500">
                Year
                <select
                  value={year}
                  onChange={(e) => setYear(e.target.value)}
                  aria-label="Filter by year"
                  className="rounded-md border border-slate-300 px-2 py-1 text-slate-700"
                >
                  <option value="all">All</option>
                  {years.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex items-center gap-1 text-slate-500">
                Type
                <select
                  value={type}
                  onChange={(e) => setType(e.target.value)}
                  aria-label="Filter by permit type"
                  className="rounded-md border border-slate-300 px-2 py-1 text-slate-700"
                >
                  <option value="all">All</option>
                  {types.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          <p className="mb-2 text-xs text-slate-400">
            {filtered.length === permits.length
              ? `${permits.length} permit${permits.length === 1 ? "" : "s"}`
              : `${filtered.length} of ${permits.length} permits`}
          </p>

          {filtered.length === 0 ? (
            <p className="text-sm text-slate-400">No permits match.</p>
          ) : (
            <Card>
              <ul className="divide-y divide-slate-100">
                {filtered.map((p) => (
                  <li key={p.id} className="px-4 py-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-slate-800">{p.permitTypeName}</span>
                          {p.permitNumber ? (
                            <Link to={`/permits/${p.permitNumber}`} className="text-sm text-slate-500 underline hover:text-slate-800">
                              {p.permitNumber}
                            </Link>
                          ) : (
                            <span className="inline-flex items-center rounded-full bg-amber-100 text-amber-800 text-xs font-medium px-2 py-0.5">
                              Pending #
                            </span>
                          )}
                          <PermitStatusBadge status={p.status} />
                          {p.conditional && (
                            <span className="inline-flex items-center rounded-full bg-amber-100 text-amber-800 text-xs font-medium px-2 py-0.5">
                              Conditional
                            </span>
                          )}
                        </div>
                        <div className="mt-1 text-sm text-slate-600">
                          {p.holderUserId ? (
                            <Link to={`/admin/users/${p.holderUserId}`} className="underline hover:text-slate-800">
                              {p.holderName ?? p.holderEmail}
                            </Link>
                          ) : (
                            (p.holderName ?? p.holderEmail ?? "—")
                          )}
                        </div>
                        <div className="mt-1 text-xs text-slate-400">
                          {periodLabel(p)}
                          {p.spotLabel && <span> · {p.spotLabel}</span>}
                        </div>
                        <div className="mt-1 flex flex-wrap gap-3 text-xs">
                          {p.applicationId && (
                            <Link to={`/admin/applications/${p.applicationId}`} className="text-slate-500 underline hover:text-slate-700">
                              View application →
                            </Link>
                          )}
                        </div>
                        {!p.permitNumber && p.status === "active" && (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              void assignNumber(p.id);
                            }}
                            className="mt-2 flex items-center gap-2"
                          >
                            <input
                              type="text"
                              value={numberDraft[p.id] ?? ""}
                              onChange={(e) => setNumberDraft((d) => ({ ...d, [p.id]: e.target.value }))}
                              placeholder="Permit #"
                              aria-label={`Assign permit number for ${p.permitTypeName}`}
                              className="rounded-md border border-slate-300 px-2 py-1 text-xs focus:border-slate-400 focus:outline-none"
                            />
                            <button
                              type="submit"
                              disabled={!(numberDraft[p.id] ?? "").trim()}
                              className="rounded-md border border-slate-800 bg-slate-800 px-3 py-1 text-xs font-medium text-white disabled:opacity-40"
                            >
                              Assign #
                            </button>
                          </form>
                        )}
                      </div>
                      {p.status === "active" && (
                        <button
                          onClick={() => void revoke(p.id)}
                          className="shrink-0 rounded-md border border-red-200 px-3 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                        >
                          Revoke
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
    </PageShell>
  );
}
