import type { components } from "@harbor/core";

// Shared parts of the compliance section (#266): the state badge, the dates, the requirements.

export type ComplianceState = components["schemas"]["ComplianceItem"]["state"];

const STATE: Record<ComplianceState, { label: string; className: string }> = {
  late: { label: "Late", className: "bg-red-100 text-red-800" },
  missing: { label: "Not done", className: "bg-amber-100 text-amber-800" },
  due_soon: { label: "Due soon", className: "bg-sky-100 text-sky-800" },
  ok: { label: "OK", className: "bg-emerald-100 text-emerald-800" },
};

export function StateBadge({ state }: { state: ComplianceState }) {
  const s = STATE[state];
  return <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ${s.className}`}>{s.label}</span>;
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

export const selectClass = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 outline-hidden focus:ring-2 focus:ring-slate-400";
