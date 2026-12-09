import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverMessage } from "../lib/apiCall";
import { appHost } from "../lib/appBase";
import { useFrameTowns } from "../map/MapFrame";
import { ContextLink } from "../tenant/ContextLink";
import { RESEARCH_STATUS_OPTIONS, researchStatusBadge } from "../authorities/factFormat";
import { Button } from "../ui/Button";
import { PageShell } from "../ui/PageShell";
import { TextField } from "../ui/TextField";

// Platform console (apex, super-admin): list all New England towns and activate Authorities.
type AuthorityTown = components["schemas"]["AuthorityTown"];
type AuthorityResearchStatus = components["schemas"]["AuthorityResearchStatus"];

export default function Municipalities() {
  usePageTitle("Authority");
  const navigate = useNavigate();
  const flash = useFlash();
  const { refreshTowns } = useFrameTowns();
  const [rows, setRows] = useState<AuthorityTown[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [researchStatus, setResearchStatus] = useState<"" | AuthorityResearchStatus>("");
  const [primaryColor, setPrimaryColor] = useState("#0ea5e9");
  const [activatingGeoid, setActivatingGeoid] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, response } = await api.GET("/admin/authorities", {
      params: researchStatus ? { query: { researchStatus } } : undefined,
    });
    if (response.ok && data) {
      setRows(data);
    }
    setLoading(false);
  }, [researchStatus]);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) => {
      const label = `${row.name}, ${row.state}`.toLowerCase();
      const plain = `${row.name} ${row.state}`.toLowerCase();
      return (
        row.name.toLowerCase().includes(q) ||
        row.state.toLowerCase().includes(q) ||
        label.includes(q) ||
        plain.includes(q) ||
        row.suggestedSlug.toLowerCase().includes(q) ||
        (row.authorityName ?? "").toLowerCase().includes(q) ||
        (row.authoritySlug ?? "").toLowerCase().includes(q)
      );
    });
  }, [rows, query]);

  async function activate(row: AuthorityTown) {
    setActivatingGeoid(row.geoid);
    try {
      await apiCall(
        () =>
          api.POST("/admin/authorities/activate", {
            body: { townGeoid: row.geoid, primaryColor },
          }),
        {
          flash,
          success: "Authority activated.",
          onError: (status, body) => {
            void load();
            const message =
              serverMessage(body) ??
              (status === 409
                ? "This town already has an active Authority."
                : "Something went wrong. Please try again.");
            flash.error(message);
            return true;
          },
          onSuccess: (detail) => {
            refreshTowns();
            if (detail) {
              navigate(`/console/authorities/${detail.slug}`);
            } else {
              void load();
            }
          },
        },
      );
    } finally {
      setActivatingGeoid(null);
    }
  }

  return (
    <PageShell
      title="Authority"
      subtitle="Activate and manage Authorities on PierKeeper."
      maxWidth="max-w-none"
      actions={
        <Link
          to="/console/authorities/compare"
          className="inline-flex items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          Compare facts
        </Link>
      }
    >
      <div className="mb-4 flex flex-wrap items-end gap-4 rounded-xl border bg-white p-4">
        <div className="min-w-[16rem] flex-1">
          <TextField
            label="Search towns"
            id="authority-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by town, state, or slug…"
          />
        </div>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-700">Research status</span>
          <select
            aria-label="Research status"
            value={researchStatus}
            onChange={(e) => setResearchStatus(e.target.value as "" | AuthorityResearchStatus)}
            className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800"
          >
            <option value="">All statuses</option>
            {RESEARCH_STATUS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-700">Brand color</span>
          <input
            type="color"
            aria-label="Brand color"
            className="h-10 w-20 rounded-sm border border-slate-300"
            value={primaryColor}
            onChange={(e) => setPrimaryColor(e.target.value)}
          />
        </label>
        <div className="pb-2 text-sm text-slate-500">
          Showing {filtered.length} of {rows.length} towns
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border bg-white">
        <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
          <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
            <tr>
              <th scope="col" className="px-4 py-3">Town</th>
              <th scope="col" className="px-4 py-3">Address</th>
              <th scope="col" className="px-4 py-3">Status</th>
              <th scope="col" className="px-4 py-3">Research</th>
              <th scope="col" className="px-4 py-3 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {filtered.map((row) => {
              const townLabel = `${row.name}, ${row.state}`;
              const displayTitle =
                row.active && row.authorityName && row.authorityName !== row.name
                  ? row.authorityName
                  : townLabel;
              const slug = row.authoritySlug;
              const detailSlug = row.active && slug ? slug : row.suggestedSlug;
              const researchBadge = researchStatusBadge(row.researchStatus, row.needsReviewCount ?? 0);
              return (
                <tr key={row.geoid} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <span
                        className="inline-block h-3 w-3 shrink-0 rounded-full border border-slate-200"
                        style={{ background: row.active ? (row.primaryColor ?? "#0ea5e9") : "#cbd5e1" }}
                      />
                      <div>
                        <Link
                          to={`/console/authorities/${detailSlug}`}
                          className="font-medium text-slate-800 hover:underline"
                        >
                          {displayTitle}
                        </Link>
                        {row.active && row.authorityName && row.authorityName !== row.name && (
                          <div className="text-xs text-slate-400">{townLabel}</div>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {row.active && slug ? (
                      <ContextLink href={`/${slug}`} className="text-xs text-slate-600 hover:underline">
                        {appHost()}/{slug}
                      </ContextLink>
                    ) : (
                      <span className="font-mono text-xs text-slate-500">{row.suggestedSlug}</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
                          row.active
                            ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                            : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        {row.active ? "Active" : "Not active"}
                      </span>
                      <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                        {`${(row.tier ?? "free").charAt(0).toUpperCase()}${(row.tier ?? "free").slice(1)}`}
                      </span>
                      {row.hidden && (
                        <span className="inline-flex items-center rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-700 ring-1 ring-amber-200">
                          Hidden
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${researchBadge.className}`}
                    >
                      {researchBadge.label}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    {row.active && slug ? (
                      <Link
                        to={`/console/authorities/${slug}`}
                        className="text-sm font-medium text-sky-700 hover:underline"
                      >
                        Manage
                      </Link>
                    ) : (
                      <div className="flex items-center justify-end gap-3">
                        <Link
                          to={`/console/authorities/${row.suggestedSlug}`}
                          className="text-sm font-medium text-sky-700 hover:underline"
                        >
                          Review
                        </Link>
                        <Button
                          type="button"
                          size="sm"
                          aria-label={`Activate ${townLabel}`}
                          disabled={activatingGeoid !== null}
                          onClick={() => void activate(row)}
                        >
                          {activatingGeoid === row.geoid ? "Activating…" : "Activate"}
                        </Button>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
            {!loading && filtered.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-sm text-slate-400">
                  {rows.length === 0 ? "No towns found." : "No towns match your search."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </PageShell>
  );
}
