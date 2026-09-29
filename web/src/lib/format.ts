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
