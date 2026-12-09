import type { components } from "@harbor/core";
import { safeWebsiteUrl } from "../tideline/TownSheet";
import { formatFactValue, type AuthorityFieldDefinition, type AuthorityFieldValueType } from "./factFormat";

export type AuthorityCompareResponse = components["schemas"]["AuthorityCompareResponse"];
export type AuthorityCompareRow = components["schemas"]["AuthorityCompareRow"];
export type AuthorityCompareVesselType = components["schemas"]["AuthorityCompareVesselType"];
export type AuthorityCompareUse = components["schemas"]["AuthorityCompareUse"];
export type AuthorityCompareState = components["schemas"]["AuthorityCompareState"];

export type CompareSortColumn = "authority" | "value" | "source" | "confirmed";
export type CompareSortDir = "asc" | "desc";

export const NEW_ENGLAND_STATES: readonly AuthorityCompareState[] = [
  "CT",
  "MA",
  "ME",
  "NH",
  "RI",
  "VT",
];

export const COMPARE_VESSEL_TYPES: ReadonlyArray<{ value: AuthorityCompareVesselType; label: string }> = [
  { value: "powerboat", label: "Powerboat" },
  { value: "sailboat", label: "Sailboat" },
  { value: "dinghy", label: "Dinghy" },
  { value: "kayak", label: "Kayak" },
  { value: "pwc", label: "PWC" },
  { value: "other", label: "Other" },
];

export const COMPARE_USES: ReadonlyArray<{ value: AuthorityCompareUse; label: string }> = [
  { value: "recreational", label: "Recreational" },
  { value: "commercial", label: "Commercial" },
];

const USD_FORMATTER = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Format integer cents as USD with thousands separators (e.g., 123456 -> "$1,234.56"). */
export function formatCurrencyCents(cents: number): string {
  return USD_FORMATTER.format(cents / 100);
}

const RATE_PERIOD_SUFFIX: Readonly<Record<string, string>> = {
  season: "season",
  year: "year",
  month: "month",
  week: "week",
  night: "night",
  hour: "hour",
  once: "one-time",
};

export function ratePeriodSuffix(period?: string | null): string {
  if (!period) return "";
  return RATE_PERIOD_SUFFIX[period] ?? period;
}

export function formatSourceLabel(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return parsed.hostname.replace(/^www\./, "");
  } catch {
    return rawUrl;
  }
}

export function parseCompareSort(raw: string | null): CompareSortColumn {
  switch (raw) {
    case "authority":
    case "value":
    case "source":
    case "confirmed":
      return raw;
    default:
      return "value";
  }
}

export function parseCompareDir(raw: string | null): CompareSortDir {
  return raw === "desc" ? "desc" : "asc";
}

function dateRangeKey(val: unknown): { start: string; end: string } | null {
  if (typeof val !== "object" || val === null) return null;
  const dr = val as { start?: unknown; end?: unknown };
  if (typeof dr.start !== "string" || typeof dr.end !== "string") return null;
  const normalize = (s: string) => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    if (/^\d{2}-\d{2}$/.test(s)) return `2000-${s}`;
    return s;
  };
  return { start: normalize(dr.start), end: normalize(dr.end) };
}

function compareTownName(a: AuthorityCompareRow, b: AuthorityCompareRow): number {
  const byName = a.name.localeCompare(b.name, "en-US", { sensitivity: "base" });
  if (byName !== 0) return byName;
  const byState = a.state.localeCompare(b.state, "en-US");
  if (byState !== 0) return byState;
  return a.geoid.localeCompare(b.geoid);
}

function compareMatchedValues(
  a: AuthorityCompareRow,
  b: AuthorityCompareRow,
  valueType: AuthorityFieldValueType,
  unit?: string | null,
): number {
  switch (valueType) {
    case "rate": {
      const ac = a.calculatedCents ?? Number.POSITIVE_INFINITY;
      const bc = b.calculatedCents ?? Number.POSITIVE_INFINITY;
      return ac - bc;
    }
    case "number": {
      const an = typeof a.value === "number" ? a.value : Number(a.value);
      const bn = typeof b.value === "number" ? b.value : Number(b.value);
      const aInvalid = Number.isNaN(an);
      const bInvalid = Number.isNaN(bn);
      if (aInvalid !== bInvalid) return aInvalid ? 1 : -1;
      return an - bn;
    }
    case "boolean": {
      const ab = a.value === true ? 1 : 0;
      const bb = b.value === true ? 1 : 0;
      return ab - bb;
    }
    case "date_range": {
      const ad = dateRangeKey(a.value);
      const bd = dateRangeKey(b.value);
      if (!ad && !bd) return 0;
      if (!ad) return 1;
      if (!bd) return -1;
      const byStart = ad.start.localeCompare(bd.start);
      if (byStart !== 0) return byStart;
      return ad.end.localeCompare(bd.end);
    }
    case "text":
    case "link":
    case "phone":
    case "email":
    default: {
      const as = formatFactValue(valueType, a.value, unit);
      const bs = formatFactValue(valueType, b.value, unit);
      return as.localeCompare(bs, "en-US", { sensitivity: "base" });
    }
  }
}

/**
 * Sort comparison rows by the selected column and true value type.
 * Missing ("—") and non-matching ("No matching rate") rows always sort LAST
 * in both ascending and descending order.
 */
export function sortCompareRows(
  rows: readonly AuthorityCompareRow[],
  column: CompareSortColumn,
  dir: CompareSortDir,
  field?: AuthorityFieldDefinition | null,
): AuthorityCompareRow[] {
  const factor = dir === "desc" ? -1 : 1;
  const valueType: AuthorityFieldValueType = field?.valueType ?? "text";

  return [...rows].sort((a, b) => {
    if (column === "authority") {
      return factor * compareTownName(a, b);
    }

    if (column === "value") {
      const aMatched = a.status === "matched";
      const bMatched = b.status === "matched";
      if (aMatched !== bMatched) return aMatched ? -1 : 1;
      if (!aMatched && !bMatched) {
        if (a.status !== b.status) return a.status === "no_matching_rate" ? -1 : 1;
        return compareTownName(a, b);
      }
      const cmp = compareMatchedValues(a, b, valueType, field?.unit);
      if (cmp !== 0) return factor * cmp;
      return compareTownName(a, b);
    }

    if (column === "source") {
      const aUrl = a.status === "matched" ? safeWebsiteUrl(a.sourceUrl ?? undefined) : null;
      const bUrl = b.status === "matched" ? safeWebsiteUrl(b.sourceUrl ?? undefined) : null;
      if ((aUrl !== null) !== (bUrl !== null)) return aUrl !== null ? -1 : 1;
      if (aUrl === null && bUrl === null) {
        if (a.status !== b.status) return a.status === "no_matching_rate" ? -1 : 1;
        return compareTownName(a, b);
      }
      const cmp = formatSourceLabel(aUrl!).localeCompare(formatSourceLabel(bUrl!), "en-US", { sensitivity: "base" })
        || aUrl!.localeCompare(bUrl!);
      if (cmp !== 0) return factor * cmp;
      return compareTownName(a, b);
    }

    // column === "confirmed"
    const aMs = a.status === "matched" && a.lastConfirmedAt ? Date.parse(a.lastConfirmedAt) : Number.NaN;
    const bMs = b.status === "matched" && b.lastConfirmedAt ? Date.parse(b.lastConfirmedAt) : Number.NaN;
    const aValid = !Number.isNaN(aMs);
    const bValid = !Number.isNaN(bMs);
    if (aValid !== bValid) return aValid ? -1 : 1;
    if (!aValid && !bValid) {
      if (a.status !== b.status) return a.status === "no_matching_rate" ? -1 : 1;
      return compareTownName(a, b);
    }
    if (aMs !== bMs) return factor * (aMs - bMs);
    return compareTownName(a, b);
  });
}
