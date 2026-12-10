import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { serverField, serverMessage } from "../lib/apiCall";
import { depthUnitOf } from "../lib/depthUnits";
import { formatMoment } from "../lib/format";
import { FieldError, fieldBorder, useFormErrors } from "../lib/formErrors";
import { patonIsAlertStatus } from "../map/featureStyles";
import { useMapData } from "../map/useMapData";
import { PageShell } from "../ui/PageShell";
import { RowLink } from "../ui/RowLink";
import { Tabs } from "../ui/Tabs";
import { useTenant } from "../tenant/TenantThemeProvider";
import {
  EMPTY_PATON_FORM,
  PatonFieldsGrid,
  PatonStatusBadge,
  formatPatonDistance,
  type Paton,
  type PatonFormValues,
} from "./shared";

type FilterKind = "all" | "attention" | "on_station" | "unchecked";

export default function AdminPatons() {
  usePageTitle("Private aids to navigation");
  const flash = useFlash();
  const tenant = useTenant();
  const brand = tenant?.theme.primaryColor ?? "#0D1B1E";
  const { data: mapData, refetch: refetchMap } = useMapData();
  const unit = depthUnitOf(mapData?.settings.depthUnit);

  const [view, setView] = useState<"active" | "archived">("active");
  const [patons, setPatons] = useState<Paton[]>([]);
  const [archivedPatons, setArchivedPatons] = useState<Paton[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [archivedLoading, setArchivedLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterKind>("all");
  const [query, setQuery] = useState("");

  const [showAdd, setShowAdd] = useState(false);
  const [addForm, setAddForm] = useState<PatonFormValues>(EMPTY_PATON_FORM);
  const [addLat, setAddLat] = useState("");
  const [addLng, setAddLng] = useState("");
  const [adding, setAdding] = useState(false);
  const addErrors = useFormErrors();

  const loadPatons = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    const { data, response, error } = await api.GET("/admin/patons");
    if (!response.ok || !data) {
      setLoadError(serverMessage(error) ?? "Could not load PATONs.");
      setLoading(false);
      return;
    }
    setPatons(data);
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadPatons();
  }, [loadPatons]);

  const loadArchivedPatons = useCallback(async () => {
    setArchivedLoading(true);
    const { data, response, error } = await api.GET("/admin/patons", {
      params: { query: { archived: true } },
    });
    setArchivedLoading(false);
    if (!response.ok || !data) {
      flash.error(serverMessage(error) ?? "Could not load archived PATONs.");
      setArchivedPatons([]);
      return;
    }
    setArchivedPatons(data);
  }, [flash]);

  async function handleRestorePaton(p: Paton) {
    setRestoringId(p.id);
    try {
      const { response, error } = await api.POST("/admin/patons/{id}/restore", {
        params: { path: { id: p.id } },
      });
      if (!response.ok) {
        flash.error(serverMessage(error) ?? "Could not restore PATON.");
        return;
      }
      flash.success(`Restored PATON ${p.aidName}.`);
      await Promise.all([loadPatons(), loadArchivedPatons()]);
      void refetchMap();
    } finally {
      setRestoringId(null);
    }
  }

  const counts = useMemo(() => {
    let onStation = 0;
    let attention = 0;
    let unchecked = 0;
    for (const p of patons) {
      if (p.latestStatus === "on_station") onStation++;
      else if (patonIsAlertStatus(p.latestStatus)) attention++;
      else unchecked++;
    }
    return { total: patons.length, onStation, attention, unchecked };
  }, [patons]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return patons.filter((p) => {
      if (filter === "attention" && !patonIsAlertStatus(p.latestStatus)) return false;
      if (filter === "on_station" && p.latestStatus !== "on_station") return false;
      if (filter === "unchecked" && p.latestStatus !== "unchecked") return false;
      if (!q) return true;
      return (
        p.aidName.toLowerCase().includes(q) ||
        p.llnrOrLocalId.toLowerCase().includes(q) ||
        p.waterway.toLowerCase().includes(q)
      );
    });
  }, [patons, filter, query]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    addErrors.clearAll();
    const lat = Number(addLat);
    const lng = Number(addLng);
    if (
      !addLat.trim() ||
      !addLng.trim() ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      addErrors.setFieldError("permittedPoint", "Enter valid latitude and longitude coordinates.");
      return;
    }
    setAdding(true);
    try {
      const { data, response, error } = await api.POST("/admin/patons", {
        body: {
          ...addForm,
          permittedPoint: { type: "Point", coordinates: [lng, lat] },
        },
      });
      if (!response.ok || !data) {
        const msg = serverMessage(error) ?? "Could not create PATON.";
        const field = serverField(error);
        if (field) {
          addErrors.setFieldError(field, msg);
        }
        flash.error(msg);
        return;
      }
      setPatons((prev) => [...prev, data].sort((a, b) => a.aidName.localeCompare(b.aidName)));
      setArchivedPatons(null);
      setAddForm(EMPTY_PATON_FORM);
      setAddLat("");
      setAddLng("");
      setShowAdd(false);
      flash.success(`Added PATON ${data.aidName}.`);
      void refetchMap();
    } finally {
      setAdding(false);
    }
  }

  return (
    <div className="tideline-surface tideline-type min-h-full">
      <PageShell
        title="Private aids to navigation"
        subtitle="Manage CG-2554 station records and log dock or boat field checks."
        maxWidth="max-w-4xl"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/console/harbor"
              className="inline-flex min-h-10 items-center rounded-lg border border-[#D9E0E0] bg-[#FBFCFB] px-3 py-2 text-xs font-medium text-[#0D1B1E] hover:bg-[#EDF0EF]"
            >
              Harbor map
            </Link>
            <button
              type="button"
              onClick={() => {
                addErrors.clearAll();
                setShowAdd((v) => !v);
              }}
              className="inline-flex min-h-10 items-center rounded-lg bg-[#C8197C] px-3.5 py-2 text-xs font-semibold text-[#FBFCFB] hover:bg-[#A8146A]"
            >
              {showAdd ? "Close form" : "Add PATON"}
            </button>
          </div>
        }
      >
        <div className="space-y-4">
          <Tabs
            label="PATON status views"
            brand={brand}
            value={view}
            onChange={(next) => {
              setView(next);
              if (next === "archived") {
                void loadArchivedPatons();
              }
            }}
            tabs={[
              { key: "active", label: "Active", count: patons.length },
              { key: "archived", label: "Archived", count: archivedPatons?.length },
            ]}
          />

          {view === "archived" ? (
            <div className="space-y-3">
              {archivedLoading && (
                <div className="rounded-xl border border-[#D9E0E0] bg-[#FBFCFB] p-6 text-sm text-[#5F7075]">
                  Loading archived PATONs…
                </div>
              )}
              {!archivedLoading && (!archivedPatons || archivedPatons.length === 0) && (
                <div className="rounded-xl border border-[#D9E0E0] bg-[#FBFCFB] p-6 text-sm text-[#5F7075]">
                  No archived PATONs.
                </div>
              )}
              {!archivedLoading && archivedPatons && archivedPatons.length > 0 && (
                <ul className="divide-y divide-[#D9E0E0] overflow-hidden rounded-xl border border-[#D9E0E0] bg-[#FBFCFB]">
                  {archivedPatons.map((p) => (
                    <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <PatonStatusBadge status={p.latestStatus} />
                          <span className="font-semibold text-[#0D1B1E]">{p.aidName}</span>
                          {p.llnrOrLocalId && (
                            <span className="text-xs text-[#5F7075] tideline-mono">{p.llnrOrLocalId}</span>
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-[#5F7075] tideline-tabular">
                          {p.waterway && <span>{p.waterway}</span>}
                          {p.removedAt && <span>Removed {formatMoment(p.removedAt)}</span>}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={restoringId === p.id}
                        onClick={() => void handleRestorePaton(p)}
                        className="inline-flex min-h-10 items-center rounded-lg border border-[#0D1B1E] bg-[#FBFCFB] px-3 py-1.5 text-xs font-semibold text-[#0D1B1E] hover:bg-[#EDF0EF] disabled:opacity-50"
                      >
                        {restoringId === p.id ? "Restoring…" : "Restore"}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : (
            <>
          {/* Tideline summary strip */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-xl border border-[#D9E0E0] bg-[#FBFCFB] p-3">
              <div className="text-xs font-medium text-[#5F7075]">Total aids</div>
              <div className="mt-1 text-xl font-bold text-[#0D1B1E] tideline-tabular">{counts.total}</div>
            </div>
            <div className="rounded-xl border border-[#D9E0E0] bg-[#FBFCFB] p-3">
              <div className="text-xs font-medium text-[#5F7075]">On station</div>
              <div className="mt-1 text-xl font-bold text-[#0D1B1E] tideline-tabular">{counts.onStation}</div>
            </div>
            <div
              className={`rounded-xl border p-3 ${
                counts.attention > 0
                  ? "border-[#C8197C] bg-[#FBFCFB]"
                  : "border-[#D9E0E0] bg-[#FBFCFB]"
              }`}
            >
              <div className={`text-xs font-medium ${counts.attention > 0 ? "text-[#C8197C]" : "text-[#5F7075]"}`}>
                Needs attention
              </div>
              <div className={`mt-1 text-xl font-bold tideline-tabular ${counts.attention > 0 ? "text-[#C8197C]" : "text-[#0D1B1E]"}`}>
                {counts.attention}
              </div>
            </div>
            <div className="rounded-xl border border-[#D9E0E0] bg-[#FBFCFB] p-3">
              <div className="text-xs font-medium text-[#5F7075]">Unchecked</div>
              <div className="mt-1 text-xl font-bold text-[#3F5157] tideline-tabular">{counts.unchecked}</div>
            </div>
          </div>

          {/* Collapsible create form (button never named Save) */}
          {showAdd && (
            <form onSubmit={(e) => void handleCreate(e)} className="rounded-xl border border-[#D9E0E0] bg-[#FBFCFB] p-4 space-y-4">
              <div className="text-sm font-semibold text-[#0D1B1E]">New PATON station (CG-2554)</div>
              <PatonFieldsGrid
                values={addForm}
                onChange={setAddForm}
                errors={addErrors.errors}
                idPrefix="new-paton"
              />
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block text-xs font-medium text-[#3F5157]" htmlFor="new-paton-lat">
                  Permitted latitude (WGS84)
                  <input
                    id="new-paton-lat"
                    type="number"
                    step="any"
                    placeholder="42.0500"
                    className={`mt-1 w-full rounded-lg border ${fieldBorder(addErrors.errors.permittedPoint)} bg-[#FBFCFB] px-3 py-2 text-sm text-[#0D1B1E] tideline-mono`}
                    value={addLat}
                    onChange={(e) => setAddLat(e.target.value)}
                  />
                </label>
                <label className="block text-xs font-medium text-[#3F5157]" htmlFor="new-paton-lng">
                  Permitted longitude (WGS84)
                  <input
                    id="new-paton-lng"
                    type="number"
                    step="any"
                    placeholder="-70.1800"
                    className={`mt-1 w-full rounded-lg border ${fieldBorder(addErrors.errors.permittedPoint)} bg-[#FBFCFB] px-3 py-2 text-sm text-[#0D1B1E] tideline-mono`}
                    value={addLng}
                    onChange={(e) => setAddLng(e.target.value)}
                  />
                </label>
              </div>
              <FieldError msg={addErrors.errors.permittedPoint} />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="submit"
                  disabled={adding}
                  className="inline-flex min-h-11 items-center rounded-lg bg-[#C8197C] px-4 py-2 text-sm font-semibold text-[#FBFCFB] hover:bg-[#A8146A] disabled:opacity-50"
                >
                  {adding ? "Creating…" : "Create PATON"}
                </button>
                <button
                  type="button"
                  onClick={() => setShowAdd(false)}
                  className="inline-flex min-h-11 items-center rounded-lg border border-[#D9E0E0] bg-[#FBFCFB] px-4 py-2 text-sm font-medium text-[#3F5157] hover:bg-[#EDF0EF]"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {/* Filter chips & search */}
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter PATONs by status">
              {(
                [
                  ["all", "All"],
                  ["attention", "Needs attention"],
                  ["on_station", "On station"],
                  ["unchecked", "Unchecked"],
                ] as [FilterKind, string][]
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  aria-pressed={filter === key}
                  className={`min-h-10 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                    filter === key
                      ? key === "attention"
                        ? "border-[#C8197C] bg-[#C8197C] text-[#FBFCFB]"
                        : "border-[#0D1B1E] bg-[#0D1B1E] text-[#FBFCFB]"
                      : "border-[#D9E0E0] bg-[#FBFCFB] text-[#3F5157] hover:bg-[#EDF0EF]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <input
              type="search"
              aria-label="Search PATONs"
              placeholder="Search aid name, LLNR, waterway"
              className="min-h-10 w-full rounded-lg border border-[#D9E0E0] bg-[#FBFCFB] px-3 py-1.5 text-sm text-[#0D1B1E] sm:w-64"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          {loading && (
            <div className="rounded-xl border border-[#D9E0E0] bg-[#FBFCFB] p-6 text-sm text-[#5F7075]">
              Loading private aids to navigation…
            </div>
          )}

          {loadError && !loading && (
            <div role="alert" className="rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-800 flex items-center justify-between gap-3">
              <span>{loadError}</span>
              <button type="button" onClick={() => void loadPatons()} className="underline font-medium">
                Retry
              </button>
            </div>
          )}

          {!loading && !loadError && filtered.length === 0 && (
            <div className="rounded-xl border border-[#D9E0E0] bg-[#FBFCFB] p-6 text-sm text-[#5F7075]">
              {patons.length === 0
                ? "No PATONs recorded yet. Add one here or place one on the harbor map."
                : "No PATONs match this filter."}
            </div>
          )}

          {!loading && !loadError && filtered.length > 0 && (
            <ul className="divide-y divide-[#D9E0E0] overflow-hidden rounded-xl border border-[#D9E0E0] bg-[#FBFCFB]">
              {filtered.map((p) => (
                <RowLink
                  key={p.id}
                  to={`/console/patons/${p.id}`}
                  actions={
                    <Link
                      to={`/console/patons/${p.id}/cg-2554`}
                      className="inline-flex min-h-10 items-center rounded-lg border border-[#D9E0E0] bg-[#FBFCFB] px-2.5 py-1.5 text-xs font-medium text-[#3F5157] hover:bg-[#EDF0EF]"
                    >
                      CG-2554
                    </Link>
                  }
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <PatonStatusBadge status={p.latestStatus} />
                    <span className="font-semibold text-[#0D1B1E]">{p.aidName}</span>
                    {p.llnrOrLocalId && (
                      <span className="text-xs text-[#5F7075] tideline-mono">{p.llnrOrLocalId}</span>
                    )}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-[#3F5157] tideline-tabular">
                    {p.waterway && <span>{p.waterway}</span>}
                    {p.structureType && <span>{p.structureType}</span>}
                    {p.latestCheckedAt ? (
                      <span>
                        Checked {formatMoment(p.latestCheckedAt)}
                        {p.latestDistanceM != null ? ` · Offset ${formatPatonDistance(p.latestDistanceM, unit)}` : ""}
                      </span>
                    ) : (
                      <span className="text-[#5F7075]">No field checks yet</span>
                    )}
                  </div>
                </RowLink>
              ))}
            </ul>
          )}
            </>
          )}
        </div>
      </PageShell>
    </div>
  );
}
