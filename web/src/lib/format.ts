/** Format a cent amount as a USD string, e.g. 12345 → "$123.45". */
export const money = (cents: number): string => `$${(cents / 100).toFixed(2)}`;

/** Convert a dollar string (from a number input) to integer cents, e.g. "123.45" → 12345. */
export const dollarsToCents = (s: string): number => Math.round(Number(s) * 100);

/** Convert integer cents back to a dollar string for a number input, e.g. 12345 → "123.45". */
export const centsToDollars = (n: number): string => (n / 100).toString();

/** All supported billing periods as [value, label] pairs. */
export const PERIODS: [string, string][] = [
  ["one_time", "One-time"],
  ["daily", "Daily"],
  ["weekly", "Weekly"],
  ["monthly", "Monthly"],
  ["seasonal", "Seasonal"],
  ["annual", "Annual"],
];

/** Human label for a billing period value, falling back to the raw value if unknown. */
export const periodLabel = (p: string): string => PERIODS.find(([v]) => v === p)?.[1] ?? p;
