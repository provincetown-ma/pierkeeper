import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import type { paths } from "@harbor/core";
import { api } from "../auth/csrf";
import { Notice } from "../auth/ui";
import {
  AUTHORITY_CARD_CLASS,
  AUTHORITY_LINK_CLASS,
  AUTHORITY_SECONDARY_BUTTON_CLASS,
  AUTHORITY_SELECT_CLASS,
  AUTHORITY_SURFACE_CLASS,
  HiddenTownBadge,
} from "../authorities/AuthorityBadges";
import {
  COMPARE_USES,
  COMPARE_VESSEL_TYPES,
  NEW_ENGLAND_STATES,
  formatCurrencyCents,
  formatSourceLabel,
  parseCompareDir,
  parseCompareSort,
  ratePeriodSuffix,
  sortCompareRows,
  type AuthorityCompareResponse,
  type AuthorityCompareState,
  type AuthorityCompareUse,
  type AuthorityCompareVesselType,
  type CompareSortColumn,
} from "../authorities/compareUtils";
import {
  GROUP_LABELS,
  TOWN_SHEET_GROUP_ORDER,
  formatCheckedDate,
  formatFactValue,
  type AuthorityFieldDefinition,
  type AuthorityFieldGroup,
} from "../authorities/factFormat";
import { serverField, serverMessage } from "../lib/apiCall";
import { fieldBorder } from "../lib/formErrors";
import { safeWebsiteUrl } from "../tideline/TownSheet";
import { Button } from "../ui/Button";
import { PageShell } from "../ui/PageShell";
import { TextField } from "../ui/TextField";
import { usePageTitle } from "../usePageTitle";

type CompareQuery = NonNullable<paths["/admin/authorities/compare"]["get"]["parameters"]["query"]>;

export default function AuthorityCompare() {
  usePageTitle("Compare authorities");
  const [params, setParams] = useSearchParams();

  const fieldParam = params.get("field") ?? "";
  const lengthParam = params.get("lengthFt") ?? "25";
  const vesselTypeParam = params.get("vesselType") ?? "";
  const taxpayerParam = params.get("taxpayer") === "true";
  const useParam: AuthorityCompareUse = params.get("use") === "commercial" ? "commercial" : "recreational";
  const stateParam = params.get("state") ?? "";
  const hideEmpty = params.get("hideEmpty") === "true";
  const includeHidden = params.get("includeHidden") === "true";
  const sortBy = parseCompareSort(params.get("sort"));
  const sortDir = parseCompareDir(params.get("dir"));

  const [lengthInput, setLengthInput] = useState(lengthParam);
  const [lengthError, setLengthError] = useState<string | null>(null);
  const [data, setData] = useState<AuthorityCompareResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    setLengthInput(lengthParam);
  }, [lengthParam]);

  const updateParam = useCallback(
    (updates: Record<string, string | null>) => {
      const next = new URLSearchParams(params);
      for (const [key, val] of Object.entries(updates)) {
        if (val === null || val === "") next.delete(key);
        else next.set(key, val);
      }
      setParams(next, { replace: true });
    },
    [params, setParams],
  );

  const validateLengthInput = (raw: string): string | null => {
    const trimmed = raw.trim();
    const num = Number(trimmed);
    if (!trimmed || !Number.isFinite(num) || num <= 0) {
      return "Vessel length must be greater than 0.";
    }
    if (num > 10000) {
      return "Vessel length must be 10,000 ft or less.";
    }
    return null;
  };

  useEffect(() => {
    let live = true;
    const errMsg = validateLengthInput(lengthParam);
    if (errMsg) {
      setLengthError(errMsg);
      setLoading(false);
      return;
    }
    const parsedLength = Number(lengthParam);
    setLengthError(null);

    const query: CompareQuery = {
      lengthFt: parsedLength,
      taxpayer: taxpayerParam,
      use: useParam,
      includeHidden,
    };
    if (fieldParam) query.field = fieldParam;
    if (vesselTypeParam) query.vesselType = vesselTypeParam as AuthorityCompareVesselType;
    if (stateParam) query.state = stateParam as AuthorityCompareState;

    setLoading(true);
    setLoadError(null);
    void api
      .GET("/admin/authorities/compare", { params: { query } })
      .then(({ data: payload, error, response }) => {
        if (!live) return;
        if (response.ok && payload) {
          setData(payload);
          setLoadError(null);
        } else {
          const msg = serverMessage(error) ?? "Could not load authority comparison.";
          if (serverField(error) === "lengthFt") {
            setLengthError(msg);
          } else {
            setLoadError(msg);
          }
        }
        setLoading(false);
      })
      .catch(() => {
        if (!live) return;
        setLoadError("Could not load authority comparison.");
        setLoading(false);
      });

    return () => {
      live = false;
    };
  }, [fieldParam, lengthParam, vesselTypeParam, taxpayerParam, useParam, stateParam, includeHidden, reloadTick]);

  const comparableFields = useMemo(() => data?.fields ?? [], [data?.fields]);
  const displayField: AuthorityFieldDefinition | null = data?.field ?? null;
  const selectedField: AuthorityFieldDefinition | null = useMemo(() => {
    if (fieldParam && comparableFields.length > 0) {
      const match = comparableFields.find((f) => f.key === fieldParam);
      if (match) return match;
    }
    return displayField;
  }, [comparableFields, displayField, fieldParam]);

  const groupedFields = useMemo(() => {
    const groups = new Map<AuthorityFieldGroup, AuthorityFieldDefinition[]>();
    for (const g of TOWN_SHEET_GROUP_ORDER) groups.set(g, []);
    for (const fld of comparableFields) {
      const list = groups.get(fld.groupKey);
      if (list) list.push(fld);
      else groups.set(fld.groupKey, [fld]);
    }
    return [...groups.entries()].filter(([, list]) => list.length > 0);
  }, [comparableFields]);

  const isSelectedRateField = selectedField?.valueType === "rate";
  const isDisplayRateField = displayField?.valueType === "rate";

  const visibleRows = useMemo(() => {
    const base = data?.rows ?? [];
    const filtered = hideEmpty ? base.filter((row) => row.status !== "missing") : base;
    return sortCompareRows(filtered, sortBy, sortDir, displayField);
  }, [data?.rows, displayField, hideEmpty, sortBy, sortDir]);

  const matchedCount = useMemo(
    () => visibleRows.filter((row) => row.status === "matched").length,
    [visibleRows],
  );

  function handleLengthChange(raw: string) {
    setLengthInput(raw);
    const errMsg = validateLengthInput(raw);
    if (errMsg) {
      setLengthError(errMsg);
      return;
    }
    setLengthError(null);
    updateParam({ lengthFt: raw.trim() });
  }

  function handleSort(column: CompareSortColumn) {
    if (sortBy === column) {
      updateParam({ sort: column, dir: sortDir === "asc" ? "desc" : "asc" });
    } else {
      updateParam({ sort: column, dir: "asc" });
    }
  }

  function sortIndicator(column: CompareSortColumn) {
    if (sortBy !== column) return null;
    return (
      <span aria-hidden="true" className="ml-1 text-tideline-magenta">
        {sortDir === "asc" ? "↑" : "↓"}
      </span>
    );
  }

  function ariaSort(column: CompareSortColumn): "ascending" | "descending" | "none" {
    if (sortBy !== column) return "none";
    return sortDir === "asc" ? "ascending" : "descending";
  }

  return (
    <div className={AUTHORITY_SURFACE_CLASS}>
      <PageShell
        title="Compare authorities"
        subtitle="Compare approved harbor fees and facts across New England towns."
        backLink={{ to: "/console/authorities", label: "Authority" }}
        maxWidth="max-w-none"
      >
        <div className={`mb-4 space-y-4 p-4 ${AUTHORITY_CARD_CLASS}`}>
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end sm:gap-4">
            <label className="block w-full sm:w-auto sm:min-w-[16rem]">
              <span className="mb-1 block text-sm font-medium text-tideline-slate">Fact</span>
              <select
                aria-label="Fact"
                value={selectedField?.key ?? fieldParam}
                disabled={comparableFields.length === 0}
                onChange={(e) => updateParam({ field: e.target.value })}
                className={`w-full ${AUTHORITY_SELECT_CLASS}`}
              >
                {comparableFields.length === 0 && (
                  <option value="">
                    {loading ? "Loading fields…" : lengthError ? "Fix vessel length first" : "No comparable fields"}
                  </option>
                )}
                {groupedFields.map(([groupKey, items]) => (
                  <optgroup key={groupKey} label={GROUP_LABELS[groupKey]}>
                    {items.map((fld) => (
                      <option key={fld.key} value={fld.key}>
                        {fld.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>

            <label className="block w-full sm:w-36">
              <span className="mb-1 block text-sm font-medium text-tideline-slate">State</span>
              <select
                aria-label="State"
                value={stateParam}
                onChange={(e) => updateParam({ state: e.target.value || null })}
                className={`w-full ${AUTHORITY_SELECT_CLASS}`}
              >
                <option value="">All states</option>
                {NEW_ENGLAND_STATES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </label>

            <div className="flex flex-wrap items-center gap-4 pb-1 sm:pb-2">
              <label className="inline-flex items-center gap-2 text-sm text-tideline-slate">
                <input
                  type="checkbox"
                  checked={hideEmpty}
                  onChange={(e) => updateParam({ hideEmpty: e.target.checked ? "true" : null })}
                  className="h-4 w-4 rounded border-tideline-line accent-tideline-magenta"
                />
                <span>Hide empty rows</span>
              </label>

              <label className="inline-flex items-center gap-2 text-sm text-tideline-slate">
                <input
                  type="checkbox"
                  checked={includeHidden}
                  onChange={(e) => updateParam({ includeHidden: e.target.checked ? "true" : null })}
                  className="h-4 w-4 rounded border-tideline-line accent-tideline-magenta"
                />
                <span>Include hidden towns</span>
              </label>
            </div>
          </div>

          {(isSelectedRateField || lengthError !== null) && (
            <div className="border-t border-tideline-line pt-4">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-tideline-muted">
                Reference vessel
              </p>
              <div className="grid grid-cols-1 gap-3 sm:flex sm:flex-wrap sm:items-start sm:gap-4">
                <div className="w-full sm:w-32">
                  <TextField
                    label="Length (ft)"
                    id="compare-length-ft"
                    type="number"
                    min="1"
                    step="any"
                    value={lengthInput}
                    onChange={(e) => handleLengthChange(e.target.value)}
                    className={`h-10 bg-tideline-paper text-tideline-abyss ${fieldBorder(lengthError ?? undefined)}`}
                  />
                  {lengthError && <p className="mt-1 text-xs text-tideline-magenta">{lengthError}</p>}
                </div>

                <label className="block w-full sm:w-44">
                  <span className="mb-1 block text-sm font-medium text-tideline-slate">Vessel type</span>
                  <select
                    aria-label="Vessel type"
                    value={vesselTypeParam}
                    onChange={(e) => updateParam({ vesselType: e.target.value || null })}
                    className={`w-full ${AUTHORITY_SELECT_CLASS}`}
                  >
                    <option value="">Any</option>
                    {COMPARE_VESSEL_TYPES.map((vt) => (
                      <option key={vt.value} value={vt.value}>
                        {vt.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block w-full sm:w-32">
                  <span className="mb-1 block text-sm font-medium text-tideline-slate">Taxpayer</span>
                  <select
                    aria-label="Taxpayer"
                    value={taxpayerParam ? "true" : "false"}
                    onChange={(e) => updateParam({ taxpayer: e.target.value === "true" ? "true" : "false" })}
                    className={`w-full ${AUTHORITY_SELECT_CLASS}`}
                  >
                    <option value="false">No</option>
                    <option value="true">Yes</option>
                  </select>
                </label>

                <label className="block w-full sm:w-40">
                  <span className="mb-1 block text-sm font-medium text-tideline-slate">Use</span>
                  <select
                    aria-label="Use"
                    value={useParam}
                    onChange={(e) => updateParam({ use: e.target.value })}
                    className={`w-full ${AUTHORITY_SELECT_CLASS}`}
                  >
                    {COMPARE_USES.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-tideline-slate">
            <span className="tideline-tabular">
              {data
                ? `Showing ${visibleRows.length} of ${data.rows.length} towns · ${matchedCount} with data`
                : loading
                  ? "Loading comparison…"
                  : lengthError
                    ? "Fix the vessel length to compare rates."
                    : loadError
                      ? "Could not load comparison."
                      : "No comparison data."}
            </span>
            {selectedField && (
              <span className="text-xs text-tideline-muted">
                {GROUP_LABELS[selectedField.groupKey]} · {selectedField.label}
              </span>
            )}
          </div>
        </div>

        {loadError && (
          <div className="mb-4">
            <Notice kind="error">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span>{loadError}</span>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className={AUTHORITY_SECONDARY_BUTTON_CLASS}
                  onClick={() => setReloadTick((t) => t + 1)}
                >
                  Retry
                </Button>
              </div>
            </Notice>
          </div>
        )}

        <div className={`overflow-x-auto ${AUTHORITY_CARD_CLASS}`}>
          <table className="min-w-full divide-y divide-tideline-line text-left text-sm">
            <thead className="bg-tideline-deep text-xs font-semibold uppercase tracking-wide text-tideline-muted">
              <tr>
                <th scope="col" aria-sort={ariaSort("authority")} className="px-4 py-3">
                  <button
                    type="button"
                    onClick={() => handleSort("authority")}
                    className="inline-flex items-center font-semibold uppercase tracking-wide text-tideline-slate hover:text-tideline-abyss"
                  >
                    Authority
                    {sortIndicator("authority")}
                  </button>
                </th>
                <th scope="col" aria-sort={ariaSort("value")} className="px-4 py-3">
                  <button
                    type="button"
                    onClick={() => handleSort("value")}
                    className="inline-flex items-center font-semibold uppercase tracking-wide text-tideline-slate hover:text-tideline-abyss"
                  >
                    Value
                    {sortIndicator("value")}
                  </button>
                </th>
                <th scope="col" aria-sort={ariaSort("source")} className="px-4 py-3">
                  <button
                    type="button"
                    onClick={() => handleSort("source")}
                    className="inline-flex items-center font-semibold uppercase tracking-wide text-tideline-slate hover:text-tideline-abyss"
                  >
                    Source
                    {sortIndicator("source")}
                  </button>
                </th>
                <th scope="col" aria-sort={ariaSort("confirmed")} className="px-4 py-3">
                  <button
                    type="button"
                    onClick={() => handleSort("confirmed")}
                    className="inline-flex items-center font-semibold uppercase tracking-wide text-tideline-slate hover:text-tideline-abyss"
                  >
                    Last confirmed
                    {sortIndicator("confirmed")}
                  </button>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-tideline-line">
              {visibleRows.map((row) => {
                const townLabel = `${row.name}, ${row.state}`;
                const safeUrl = row.status === "matched" ? safeWebsiteUrl(row.sourceUrl ?? undefined) : null;
                const confirmedLabel =
                  row.status === "matched" && row.lastConfirmedAt
                    ? formatCheckedDate(row.lastConfirmedAt)
                    : "";

                return (
                  <tr key={row.geoid} className="transition-colors hover:bg-tideline-fog/60">
                    <td className="px-4 py-3 align-top">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          to={`/console/authorities/${row.slug}`}
                          className={AUTHORITY_LINK_CLASS}
                        >
                          {townLabel}
                        </Link>
                        {row.hidden && <HiddenTownBadge />}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-tideline-muted">
                        <span className="tideline-mono text-[11px]">{row.slug}</span>
                        {row.authorityName && row.authorityName !== row.name && (
                          <span>· {row.authorityName}</span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 align-top">
                      {row.status === "missing" && <span className="text-tideline-muted">—</span>}
                      {row.status === "no_matching_rate" && (
                        <span className="text-tideline-slate">No matching rate</span>
                      )}
                      {row.status === "matched" && displayField && (
                        <div className="flex flex-wrap items-baseline gap-x-2">
                          {isDisplayRateField && row.calculatedCents != null ? (
                            <span className="tideline-tabular font-semibold text-tideline-abyss tabular-nums">
                              {formatCurrencyCents(row.calculatedCents)}
                              {!row.seasonal && row.ratePeriod && (
                                <span className="ml-1 text-xs font-normal text-tideline-muted">
                                  / {ratePeriodSuffix(row.ratePeriod)}
                                </span>
                              )}
                            </span>
                          ) : (
                            <span
                              className={`font-medium text-tideline-abyss ${
                                displayField.valueType === "number" || displayField.valueType === "date_range"
                                  ? "tideline-tabular tabular-nums"
                                  : ""
                              }`}
                            >
                              {formatFactValue(displayField.valueType, row.value, displayField.unit)}
                            </span>
                          )}
                          {isDisplayRateField && row.matchCount > 1 && (
                            <span className="tideline-tabular text-xs text-tideline-muted">
                              +{row.matchCount - 1} other {row.matchCount - 1 === 1 ? "rate" : "rates"}
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 align-top">
                      {safeUrl ? (
                        <a
                          href={safeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="tideline-mono inline-block max-w-[16rem] truncate text-xs text-tideline-abyss hover:text-tideline-magenta hover:underline"
                          title={safeUrl}
                        >
                          {formatSourceLabel(safeUrl)}
                        </a>
                      ) : (
                        <span className="text-tideline-muted">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 align-top">
                      {confirmedLabel ? (
                        <span className="tideline-tabular whitespace-nowrap text-xs text-tideline-slate tabular-nums">
                          {confirmedLabel}
                        </span>
                      ) : (
                        <span className="text-tideline-muted">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {loading && visibleRows.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center text-sm text-tideline-muted">
                    Loading comparison…
                  </td>
                </tr>
              )}
              {!loading && visibleRows.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center text-sm text-tideline-muted">
                    {lengthError && !data
                      ? "Enter a valid vessel length to compare rates."
                      : "No towns match these filters."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </PageShell>
    </div>
  );
}
