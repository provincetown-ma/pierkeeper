import type { components } from "@harbor/core";
import { StateGlyph, type TidelineState } from "../tideline/StateGlyph";

// Shared parts of the compliance section (#266, #548): Tideline surfaces, state badges, dates, and requirements.

export type ComplianceState = components["schemas"]["ComplianceItem"]["state"];

export const tidelineSurfaceClass =
  "tideline-surface tideline-type min-w-0 rounded-xl border border-tideline-line p-3 sm:p-5";
export const tidelineCardClass =
  "rounded-xl border border-tideline-line bg-tideline-paper";
export const tidelinePrimaryButtonClass =
  "bg-tideline-magenta! hover:bg-tideline-magenta-hover! text-white border border-transparent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta disabled:opacity-60";
export const tidelineSecondaryButtonClass =
  "border-tideline-line! bg-tideline-paper text-tideline-abyss! hover:bg-tideline-fog focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta disabled:opacity-50";
export const tidelineLinkClass =
  "font-medium text-tideline-abyss underline decoration-tideline-line underline-offset-2 hover:text-tideline-magenta";
export const tidelineLabelClass = "mb-1 block text-sm font-medium text-tideline-slate";
export const tidelineCheckboxClass = "mt-1 accent-tideline-abyss";
export const tidelineRadioClass = "accent-tideline-abyss";
export const tidelineCalloutInfoClass =
  "rounded-lg border border-tideline-line border-l-4 border-l-tideline-slate bg-tideline-shoal/35 p-3 text-sm text-tideline-abyss";
export const tidelineCalloutActionClass =
  "rounded-lg border border-tideline-magenta/40 border-l-4 border-l-tideline-magenta bg-tideline-paper p-3 text-sm text-tideline-abyss";
export const tidelineCalloutCriticalClass =
  "rounded-lg border border-tideline-magenta bg-tideline-paper p-3 text-sm text-tideline-magenta";

const badgeBase =
  "inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap";

const STATE: Record<ComplianceState, { label: string; glyph: TidelineState; pillClass: string; glyphClass?: string }> = {
  late: {
    label: "Late",
    glyph: "lapses_soon",
    pillClass: `${badgeBase} border-tideline-magenta bg-tideline-paper font-semibold text-tideline-magenta`,
  },
  missing: {
    label: "Not done",
    glyph: "asked_for",
    pillClass: `${badgeBase} border-tideline-magenta/55 bg-tideline-paper text-tideline-magenta`,
  },
  due_soon: {
    label: "Due soon",
    glyph: "in_grace",
    pillClass: `${badgeBase} border-tideline-line bg-tideline-shoal/50 text-tideline-abyss`,
    glyphClass: "text-tideline-abyss!",
  },
  ok: {
    label: "OK",
    glyph: "held",
    pillClass: `${badgeBase} border-tideline-line bg-tideline-fog text-tideline-abyss`,
    glyphClass: "text-tideline-abyss!",
  },
};

export function StateBadge({ state }: { state: ComplianceState }) {
  const s = STATE[state];
  return (
    <span className={s.pillClass}>
      <StateGlyph state={s.glyph} label={s.label} size="sm" className={s.glyphClass} />
    </span>
  );
}

export type ComplianceBadgeTone = "ok" | "info" | "action" | "critical";

const TONE_SPEC: Record<ComplianceBadgeTone, { glyph: TidelineState; pillClass: string; glyphClass?: string }> = {
  ok: {
    glyph: "held",
    pillClass: `${badgeBase} border-tideline-line bg-tideline-fog text-tideline-abyss`,
    glyphClass: "text-tideline-abyss!",
  },
  info: {
    glyph: "open",
    pillClass: `${badgeBase} border-tideline-line bg-tideline-shoal/50 text-tideline-abyss`,
    glyphClass: "text-tideline-abyss!",
  },
  action: {
    glyph: "asked_for",
    pillClass: `${badgeBase} border-tideline-magenta/55 bg-tideline-paper text-tideline-magenta`,
  },
  critical: {
    glyph: "lapses_soon",
    pillClass: `${badgeBase} border-tideline-magenta bg-tideline-paper font-semibold text-tideline-magenta`,
  },
};

export function ComplianceStatusBadge({ label, tone }: { label: string; tone: ComplianceBadgeTone }) {
  const spec = TONE_SPEC[tone];
  return (
    <span className={spec.pillClass}>
      <StateGlyph state={spec.glyph} label={label} size="sm" className={spec.glyphClass} />
    </span>
  );
}

/** Today in Massachusetts, as YYYY-MM-DD (the server's calendar for due dates). */
export function todayInMassachusetts(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** The same calendar day one year later. */
export function oneYearAfter(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const next = new Date(Date.UTC(y + 1, m - 1, d));
  return next.toISOString().slice(0, 10);
}

/** "2026-11-02" → "November 2, 2026". */
export function formatDay(day?: string): string {
  if (!day) return "";
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" });
}

/** The requirements of 201 CMR 17.00 that evidence can support (docs/security/201-cmr-17-assessment.md). */
export const REQUIREMENTS: { value: string; label: string }[] = [
  { value: "17.03(1)", label: "17.03(1) The written program" },
  { value: "17.03(2)(a)", label: "17.03(2)(a) Responsible employee" },
  { value: "17.03(2)(b)", label: "17.03(2)(b) Risk assessment and training" },
  { value: "17.03(2)(c)", label: "17.03(2)(c) Records outside the office" },
  { value: "17.03(2)(d)", label: "17.03(2)(d) Disciplinary measures" },
  { value: "17.03(2)(e)", label: "17.03(2)(e) Access removed when someone leaves" },
  { value: "17.03(2)(f)", label: "17.03(2)(f) Service providers" },
  { value: "17.03(2)(g)", label: "17.03(2)(g) Physical access" },
  { value: "17.03(2)(h)", label: "17.03(2)(h) Monitoring the program" },
  { value: "17.03(2)(i)", label: "17.03(2)(i) Yearly review" },
  { value: "17.03(2)(j)", label: "17.03(2)(j) Incidents" },
  { value: "17.04(1)", label: "17.04(1) Secure sign-in" },
  { value: "17.04(2)", label: "17.04(2) Access control" },
  { value: "17.04(3)", label: "17.04(3) Encryption in transit" },
  { value: "17.04(4)", label: "17.04(4) Monitoring for unauthorized access" },
  { value: "17.04(5)", label: "17.04(5) Laptop and device encryption" },
  { value: "17.04(6)", label: "17.04(6) Firewall and patches" },
  { value: "17.04(7)", label: "17.04(7) Malware protection" },
  { value: "17.04(8)", label: "17.04(8) Security training" },
  { value: "backup", label: "Backup restore test (the program, once a year)" },
];

export function requirementLabel(value: string): string {
  return REQUIREMENTS.find((r) => r.value === value)?.label ?? value;
}

export const selectClass =
  "w-full rounded-lg border border-tideline-line bg-tideline-paper px-3 py-2 text-tideline-abyss outline-hidden focus:ring-2 focus:ring-tideline-slate";
