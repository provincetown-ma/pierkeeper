import type { components } from "@harbor/core";
import { formatDay, money } from "../lib/format";
import type { TidelineState } from "../tideline/StateGlyph";

export type AuthorityFactDetail = components["schemas"]["AuthorityFactDetail"];
export type AuthorityFieldDefinition = components["schemas"]["AuthorityFieldDefinition"];
export type AuthorityFieldGroup = components["schemas"]["AuthorityFieldGroup"];
export type AuthorityFieldValueType = components["schemas"]["AuthorityFieldValueType"];
export type AuthorityResearchStatus = components["schemas"]["AuthorityResearchStatus"];
export type AuthoritySourceKind = components["schemas"]["AuthoritySourceKind"];
export type ResearchQualifiers = components["schemas"]["ResearchQualifiers"];

/** Fixed display order of groups on the Town Sheet preview. */
export const TOWN_SHEET_GROUP_ORDER: readonly AuthorityFieldGroup[] = [
  "moorings",
  "slips",
  "transient",
  "launch_ramp",
  "office",
  "links",
];

export const LEFT_RAIL_GROUPS: readonly AuthorityFieldGroup[] = [
  "moorings",
  "slips",
  "transient",
];

export const RIGHT_RAIL_GROUPS: readonly AuthorityFieldGroup[] = [
  "office",
  "launch_ramp",
  "links",
];

export const GROUP_LABELS: Readonly<Record<AuthorityFieldGroup, string>> = {
  moorings: "Moorings",
  slips: "Slips",
  transient: "Transient",
  launch_ramp: "Launch ramp",
  office: "Office",
  links: "Links",
};

export const RESEARCH_STATUS_OPTIONS: ReadonlyArray<{
  value: AuthorityResearchStatus;
  label: string;
}> = [
  { value: "needs_review", label: "Needs review" },
  { value: "source_changed", label: "Source changed" },
  { value: "queued", label: "Queued" },
  { value: "up_to_date", label: "Up to date" },
  { value: "not_researched", label: "Not researched" },
];

export function researchStatusBadge(
  status?: AuthorityResearchStatus | null,
  needsReviewCount = 0,
): { label: string; className: string; glyphState: TidelineState } {
  switch (status) {
    case "needs_review":
      return {
        label: needsReviewCount > 0 ? `Needs review · ${needsReviewCount}` : "Needs review",
        className: "border border-tideline-magenta/45 bg-tideline-paper text-tideline-magenta",
        glyphState: "asked_for",
      };
    case "source_changed":
      return {
        label: "Source changed",
        className: "border border-tideline-magenta/45 bg-tideline-paper text-tideline-magenta",
        glyphState: "lapses_soon",
      };
    case "queued":
      return {
        label: "Queued",
        className: "border border-tideline-line bg-tideline-shoal/45 text-tideline-abyss",
        glyphState: "in_grace",
      };
    case "up_to_date":
      return {
        label: "Up to date",
        className: "border border-tideline-line bg-tideline-shoal/50 text-tideline-abyss",
        glyphState: "held",
      };
    default:
      return {
        label: "Not researched",
        className: "border border-tideline-line bg-tideline-fog text-tideline-slate",
        glyphState: "open",
      };
  }
}

export function sourceKindBadge(kind: AuthoritySourceKind): { label: string; className: string } {
  switch (kind) {
    case "official":
      return {
        label: "Official",
        className: "border border-tideline-line bg-tideline-shoal/60 text-tideline-abyss",
      };
    case "state":
      return {
        label: "State",
        className: "border border-tideline-line bg-tideline-paper text-tideline-abyss",
      };
    case "vendor_portal":
      return {
        label: "Vendor portal via official page",
        className: "border border-tideline-line bg-tideline-fog text-tideline-slate",
      };
  }
}

/** Return a normalized http or https URL string, or null for any other protocol. */
export function safeHttpUrl(raw?: string | null): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.href;
  } catch {
    return null;
  }
}

export function formatPhoneDisplay(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("1")) {
    return `(${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`;
  }
  if (digits.length === 10) {
    return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  return raw;
}

const PERIOD_LABELS: Readonly<Record<string, string>> = {
  season: "season",
  year: "year",
  month: "month",
  week: "week",
  night: "night",
  hour: "hour",
  once: "one-time",
};

const BASIS_LABELS: Readonly<Record<string, string>> = {
  per_vessel: "per vessel",
  per_foot: "per ft",
};

function formatMonthDay(raw: string): string {
  const full = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (full) return formatDay(raw);
  const md = /^(\d{2})-(\d{2})$/.exec(raw);
  if (!md) return raw;
  const d = new Date(2000, Number(md[1]) - 1, Number(md[2]));
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export interface RateJson {
  amount_cents: number;
  period: string;
  basis: string;
  base_length_ft?: number;
  overage_cents_per_ft?: number;
  minimum_cents?: number;
}

export function formatFactValue(
  valueType: AuthorityFieldValueType,
  value: unknown,
  unit?: string | null,
): string {
  if (value === null || value === undefined) return "—";
  switch (valueType) {
    case "boolean":
      return value === true ? "Yes" : value === false ? "No" : String(value);
    case "number": {
      const n = typeof value === "number" ? value : Number(value);
      if (Number.isNaN(n)) return String(value);
      return unit ? `${n} ${unit}` : String(n);
    }
    case "phone":
      return typeof value === "string" ? formatPhoneDisplay(value) : String(value);
    case "date_range": {
      if (typeof value === "object" && value !== null) {
        const dr = value as { start?: string; end?: string };
        if (dr.start && dr.end) {
          return `${formatMonthDay(dr.start)} – ${formatMonthDay(dr.end)}`;
        }
      }
      return JSON.stringify(value);
    }
    case "rate": {
      if (typeof value === "object" && value !== null && "amount_cents" in value) {
        const r = value as RateJson;
        const period = PERIOD_LABELS[r.period] ?? r.period;
        const basis = BASIS_LABELS[r.basis] ?? r.basis;
        const parts = [`${money(r.amount_cents)} / ${period} (${basis})`];
        if (r.base_length_ft != null && r.overage_cents_per_ft != null) {
          parts.push(`over ${r.base_length_ft} ft: +${money(r.overage_cents_per_ft)}/ft`);
        }
        if (r.minimum_cents != null) {
          parts.push(`min ${money(r.minimum_cents)}`);
        }
        return parts.join(" · ");
      }
      return JSON.stringify(value);
    }
    case "link":
    case "email":
    case "text":
    default:
      return typeof value === "string" ? value : JSON.stringify(value);
  }
}

const RESIDENCY_LABELS: Readonly<Record<string, string>> = {
  resident: "Resident",
  non_resident: "Non-resident",
  taxpayer: "Taxpayer",
  non_taxpayer: "Non-taxpayer",
};

const VESSEL_TYPE_LABELS: Readonly<Record<string, string>> = {
  powerboat: "Powerboat",
  sailboat: "Sailboat",
  dinghy: "Dinghy",
  kayak: "Kayak",
  pwc: "PWC",
  other: "Other vessel",
};

const USE_LABELS: Readonly<Record<string, string>> = {
  recreational: "Recreational",
  commercial: "Commercial",
};

export function formatQualifiers(q?: ResearchQualifiers | null): string[] {
  if (!q) return [];
  const chips: string[] = [];
  if (q.residency) chips.push(RESIDENCY_LABELS[q.residency] ?? q.residency);
  if (q.vessel_type) chips.push(VESSEL_TYPE_LABELS[q.vessel_type] ?? q.vessel_type);
  if (q.use) chips.push(USE_LABELS[q.use] ?? q.use);
  if (q.min_length_ft != null && q.max_length_ft != null) {
    chips.push(`${q.min_length_ft}–${q.max_length_ft} ft`);
  } else if (q.min_length_ft != null) {
    chips.push(`>= ${q.min_length_ft} ft`);
  } else if (q.max_length_ft != null) {
    chips.push(`<= ${q.max_length_ft} ft`);
  }
  if (q.location) chips.push(q.location);
  return chips;
}

export function valuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (typeof a !== "object") return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, i) => valuesEqual(v, b[i]));
  }
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  const ak = Object.keys(ao).filter((k) => ao[k] !== undefined);
  const bk = Object.keys(bo).filter((k) => bo[k] !== undefined);
  if (ak.length !== bk.length) return false;
  return ak.every((k) => Object.hasOwn(bo, k) && valuesEqual(ao[k], bo[k]));
}

export function formatConfidence(c?: number | null): string | null {
  if (c === null || c === undefined || Number.isNaN(c)) return null;
  return `${Math.round(c * 100)}%`;
}

export function formatCheckedDate(iso?: string | null): string {
  if (!iso) return "";
  const day = iso.slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    return formatDay(day);
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}
