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

// Stripe's brand codes, as a payer recognizes them. Mirrors CardLabel in the Go activity code.
const CARD_BRANDS: Record<string, string> = {
  visa: "Visa", mastercard: "Mastercard", amex: "American Express", discover: "Discover",
  diners: "Diners Club", jcb: "JCB", unionpay: "UnionPay", cartes_bancaires: "Cartes Bancaires",
  eftpos_au: "eftpos", interac: "Interac", link: "Link",
  us_bank_account: "Bank",
};

// cardLabel names the card or bank account that paid: "Visa •••• 4242", "Bank •••• 6789",
// "Link", or "card" when unknown.
export function cardLabel(brand?: string | null, last4?: string | null): string {
  if (!brand) return "card";
  const name = CARD_BRANDS[brand] ?? brand.charAt(0).toUpperCase() + brand.slice(1).replace(/_/g, " ");
  return last4 ? `${name} •••• ${last4}` : name;
}

// paymentMethodLabel names how a payment was made, with the card when a card paid:
// "Visa •••• 4242", "Bank •••• 6789", "check", "cash". A bank payment whose account Stripe
// has not given yet is "Bank".
export function paymentMethodLabel(method?: string | null, brand?: string | null, last4?: string | null): string {
  if (method === "us_bank_account" && !brand) return "Bank";
  if (method === "card" || brand) return cardLabel(brand, last4);
  return method || "";
}

// formatDay shows a YYYY-MM-DD date as "Sep 29, 2026". It reads the date as a calendar day,
// not a UTC instant, so it never shows the day before in a time zone west of UTC.
export function formatDay(day?: string | null): string {
  if (!day) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return day;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

// formatPeriod shows a permit term: "Sep 29, 2026 – Dec 31, 2026", or "… – no expiry".
export function formatPeriod(start?: string | null, end?: string | null): string {
  if (!start && !end) return "No expiry";
  return `${start ? formatDay(start) : "—"} – ${end ? formatDay(end) : "no expiry"}`;
}

// formatMoment shows a timestamp as "Sep 29, 2026, 3:04 PM" in the viewer's time zone.
export function formatMoment(ts?: string | null): string {
  if (!ts) return "—";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

/** The size of a file in words (e.g. "300 bytes", "12 KB", "1.5 MB"). */
export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
