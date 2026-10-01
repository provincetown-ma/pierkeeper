// Accounting report helpers: date ranges and CSV export. Pure, so they are unit-tested.
import type { components } from "@harbor/core";
import { paymentMethodLabel } from "./format";

export type EarnedReport = components["schemas"]["EarnedReport"];
export type OwedReport = components["schemas"]["OwedReport"];
export type ReportLine = components["schemas"]["ReportLine"];

export type DateRange = { from: string; to: string };
export type RangePreset = "this_month" | "last_month" | "this_year" | "last_year";

export const RANGE_PRESETS: { key: RangePreset; label: string }[] = [
  { key: "this_month", label: "This month" },
  { key: "last_month", label: "Last month" },
  { key: "this_year", label: "This year" },
  { key: "last_year", label: "Last year" },
];

// isoDay writes a local calendar day as YYYY-MM-DD.
export function isoDay(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// presetRange gives the inclusive days of a preset, counted from today.
export function presetRange(preset: RangePreset, today: Date = new Date()): DateRange {
  const y = today.getFullYear();
  const m = today.getMonth();
  switch (preset) {
    case "this_month":
      return { from: isoDay(new Date(y, m, 1)), to: isoDay(new Date(y, m + 1, 0)) };
    case "last_month":
      return { from: isoDay(new Date(y, m - 1, 1)), to: isoDay(new Date(y, m, 0)) };
    case "this_year":
      return { from: `${y}-01-01`, to: `${y}-12-31` };
    case "last_year":
      return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31` };
  }
}

// csvCell quotes a value when it holds a comma, a quote or a line break. A value that a
// spreadsheet would read as a formula (=, +, -, @) gets a leading quote mark, so a name
// typed by a resident can never run as a formula in the treasurer's spreadsheet.
export function csvCell(v: string | number): string {
  let s = String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: (string | number)[][]): string {
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

const dollars = (cents: number) => (cents / 100).toFixed(2);
const day = (ts: string) => isoDay(new Date(ts));

// earnedCsv is one row per line: payments as positive amounts, refunds as negative.
export function earnedCsv(r: EarnedReport): string {
  const rows: (string | number)[][] = [
    ["Date", "Type", "GL code", "Description", "Person", "Email", "Invoice", "Method", "Reference", "Amount", "Clearing"],
  ];
  const line = (l: ReportLine, type: string, sign: number) => [
    day(l.at), type, l.glCode, l.description, l.holderName, l.holderEmail, l.invoiceReference,
    paymentMethodLabel(l.method), l.reference, dollars(sign * l.amountCents), l.clearing ? "yes" : "",
  ];
  const all = [
    ...r.collected.map((l) => ({ l, type: "Payment", sign: 1 })),
    ...r.refunded.map((l) => ({ l, type: "Refund", sign: -1 })),
  ].sort((a, b) => a.l.at.localeCompare(b.l.at));
  for (const { l, type, sign } of all) rows.push(line(l, type, sign));
  return toCsv(rows);
}

// owedCsv is one row per owed line, oldest first.
export function owedCsv(r: OwedReport): string {
  const rows: (string | number)[][] = [
    ["Issued", "Days owed", "GL code", "Description", "Person", "Email", "Invoice", "Amount"],
  ];
  for (const l of r.lines) {
    rows.push([day(l.at), l.ageDays, l.glCode, l.description, l.holderName, l.holderEmail, l.invoiceReference, dollars(l.amountCents)]);
  }
  return toCsv(rows);
}
