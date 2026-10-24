// A guest's purchase token: the key the shop gives a person who bought online with only an
// email, so the five holder payment routes open that ONE invoice (X-Purchase-Token). It is
// kept in sessionStorage for the bank sign-in round trip and cleared when the payment is done.
const KEY = "harbor.purchaseToken";

export type HeldToken = { token: string; invoiceId: string };

let held: HeldToken | null = null;

export function setPurchaseToken(t: HeldToken): void {
  held = t;
  try {
    sessionStorage.setItem(KEY, JSON.stringify(t));
  } catch {
    // Storage can be blocked. The token still lives in memory for this page.
  }
}

export function getPurchaseToken(): HeldToken | null {
  if (held) return held;
  try {
    const raw = sessionStorage.getItem(KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<HeldToken>) : null;
    held = parsed && typeof parsed.token === "string" && typeof parsed.invoiceId === "string" ? { token: parsed.token, invoiceId: parsed.invoiceId } : null;
  } catch {
    held = null;
  }
  return held;
}

export function clearPurchaseToken(): void {
  held = null;
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Nothing to do.
  }
}

// tokenRoute says whether an API path is one of the five holder payment routes a purchase
// token may open: the invoice read, its payment options, its checkout, and the checkout
// status and cancel. Pure.
export function tokenRoute(path: string): boolean {
  return /\/api\/v1\/(invoices\/[^/]+(\/payment-options|\/checkout)?|checkout\/(status|cancel))$/.test(path) && !path.endsWith("/invoices/mine");
}
